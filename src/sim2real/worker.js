import { nextDeadline } from './clock.js';
import { msg } from '../locales/index.js';
import { handFeedback, initialHandAngles } from './hand-feedback.js';

export function createRemote(send, info, meta) {
  const jointIndices = new Map(info.joints.map((name, i) => [name, i]));
  const sources = meta.joints.map((name) => jointIndices.get(name));
  const pending = new Map();
  const qpos = [],
    qvel = [],
    torque = new Array(sources.length);
  const sides = ['left', 'right'];
  let jaws = {},
    hands = {},
    endEffector = null;
  let deadline;
  let sample,
    serial = 0,
    lease,
    activation,
    fault;
  let body = true,
    commandRows,
    rows;

  function request(op, args) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      send('remote-request', { request: id, op, args });
      pending.set(id, { resolve, reject });
    });
  }

  function status() {
    if (fault) throw fault;
    if (!sample) throw new Error(msg.robot.incomplete);
    return sample;
  }

  function jointRow(snapshot, index) {
    const row = snapshot.joints[index];
    if (!Number.isFinite(row?.[0])) throw new Error(msg.robot.incomplete + ' · ' + info.joints[index]);
    return row;
  }

  function read(data) {
    const now = performance.now();
    deadline ??= now;
    const time = now / 1000;
    if (lease && !body) return { time };
    const snapshot = status();
    const q = data.qpos,
      v = data.qvel;
    for (let i = 0; i < q.length; i++) qpos[i] = q[i];
    for (let i = 0; i < v.length; i++) qvel[i] = v[i];
    for (let i = 0; i < sources.length; i++) {
      const row = snapshot.joints[sources[i]];
      qpos[meta.qadr[i]] = row?.[0] ?? NaN;
      qvel[meta.dofs[i]] = row?.[1] ?? NaN;
      torque[i] = row?.[2] ?? NaN;
    }
    if (meta.lift && Number.isFinite(snapshot.lift?.height))
      qpos[meta.lift.qadr] = q[meta.lift.qadr] = snapshot.lift.height;
    for (let i = 0; i < sides.length; i++) {
      const side = sides[i];
      const angles =
        meta.tools[side] === 'gripper' ? snapshot.grippers?.[side] : snapshot.hands?.[side]?.[0];
      if (!angles) continue;
      const axes = meta.hand_q[i];
      for (let j = 0; j < axes.length; j++)
        if (Number.isFinite(angles[j])) qpos[axes[j]] = q[axes[j]] = angles[j];
    }
    return { time, qpos, qvel, torque };
  }

  function sendCommand() {
    if (fault) throw fault;
    send('remote-command', { value: { lease, rows, jaws, hands } });
    return hands;
  }

  function stop() {
    const owned = lease;
    deadline = undefined;
    lease = null;
    activation = null;
    endEffector = null;
    jaws = {};
    hands = {};
    fault = null;
    if (owned) send('remote-release', { lease: owned });
    for (const task of pending.values()) task.reject(new Error(msg.robot.ended));
    pending.clear();
  }

  return {
    info,
    status,
    read,
    stop,
    get active() {
      return !!lease && !activation;
    },
    joint(name) {
      return jointRow(status(), jointIndices.get(name)).slice(0, 3);
    },
    receive(state) {
      if (!sample || state.t > sample.t) sample = state;
    },
    controlEvent(event) {
      if (!lease || event.lease !== lease) return;
      if (!fault || event.event === 'standby') fault = new Error(event.error);
    },
    response({ request, result, error }) {
      const task = pending.get(request);
      pending.delete(request);
      if (error) task?.reject(new Error(error));
      else task?.resolve(result);
    },
    async start(kind, options, controlBody, selection) {
      if (activation || lease) throw new Error(msg.robot.active);
      const grippers = kind === 'gripper',
        wuji = kind === 'wuji_hand2',
        lift = kind === 'lift' && info.lift;
      if (!controlBody && !grippers && !wuji && !lift) throw new Error(msg.robot.handUnsupported);
      body = controlBody;
      const attempt = (activation = Symbol());
      try {
        const subset = selection !== null;
        const op = lift ? 'acquire-lift' : subset ? 'acquire-joints' : body ? 'acquire' : 'acquire-hand';
        const result = await request(op, {
          grippers,
          hands: wuji ? options : {},
          joints: body ? (selection ?? meta.joints) : [],
        });
        if (activation !== attempt) throw new Error(msg.robot.ended);
        lease = result.lease;
        if (result.state) this.receive(result.state);
        commandRows = result.joints.map((name) => meta.joints.indexOf(name));
        if (commandRows.includes(-1)) throw new Error(msg.robot.mismatch);
        rows = commandRows.map(() => new Array(5));
        if (grippers)
          for (const side of info.grippers) {
            const q = result.jaws?.[side] ?? sample?.grippers?.[side]?.[0];
            if (!Number.isFinite(q)) throw Error(msg.robot.incomplete);
            jaws[side] = q;
          }
        hands = Object.fromEntries(result.hands.map((side) => [side, initialHandAngles(status(), side)]));
        endEffector = kind;
        activation = null;
      } catch (error) {
        if (activation === attempt) stop();
        throw error;
      }
    },
    lift(height) {
      if (!lease || endEffector !== 'lift') throw Error(msg.robot.invalidCommand);
      return request('lift', { lease, height });
    },
    write(command) {
      if (!lease || !body) throw new Error(msg.robot.invalidCommand);
      for (let i = 0; i < commandRows.length; i++) {
        const axis = commandRows[i];
        for (let k = 0; k < 5; k++) rows[i][k] = command[k][axis];
      }
      return sendCommand();
    },
    hand(side, value) {
      const key = sides[side];
      if (Object.hasOwn(hands, key) && value.length === 20 && value.every(Number.isFinite))
        hands[key] = value;
      else if (
        endEffector === 'gripper' &&
        info.grippers.includes(key) &&
        value.length === 1 &&
        Number.isFinite(value[0])
      )
        jaws[key] = value[0];
      else throw new Error(msg.robot.invalidTarget);
    },
    jawTargets() {
      return sides.map((side) => jaws[side] ?? NaN);
    },
    handFeedback(side) {
      return handFeedback(status(), sides[side]);
    },
    deviceState(side, kind) {
      if ((kind ?? endEffector) === 'wuji_hand2') {
        const [positions, efforts] = handFeedback(status(), sides[side]);
        return [positions, efforts];
      }
      const values = status().grippers?.[sides[side]];
      return [[values?.[0] ?? NaN], [values?.[2] ?? NaN]];
    },
    sendTools() {
      if (body || !lease) throw Error(msg.robot.invalidCommand);
      return sendCommand();
    },
    cycle(dt) {
      const now = performance.now();
      deadline = nextDeadline(deadline ?? now, dt * 1000, now);
      return new Promise((resolve) => setTimeout(resolve, deadline - now));
    },
    async observation(name) {
      const frame = await this.camera(name, null, 2);
      if (!frame) throw Error('Camera unavailable');
      const joints = sample && status().joints;
      const q = joints && sources.map((i) => joints[i]?.[0]);
      const group = name.endsWith('.global') ? 'head' : name.split('.').at(-1).replace('_wrist', '_arm');
      const measured = (indices) => indices.every((i) => Number.isFinite(q[i]));
      return q && measured(meta.groups.waist) && measured(meta.groups[group])
        ? { ...frame, q }
        : { ...frame, sync: 'missing-state' };
    },
    camera(name, after, timeout) {
      return request('camera', { name, after, timeout });
    },
  };
}
