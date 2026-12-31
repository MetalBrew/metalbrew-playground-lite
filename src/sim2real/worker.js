import { nextDeadline } from './clock.js';
import { msg } from '../locales/index.js';
import { handFeedback, initialHandAngles } from './hand-feedback.js';

export function createRemote(send, info, meta, onState) {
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
  let deadline, timer, resume;
  let sample,
    serial = 0,
    active = false,
    activation,
    fault;
  let body = true,
    commandRows,
    rows;

  function request(op, args) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      send('remote-request', { request: id, op, args });
      pending.set(id, { op, resolve, reject });
    });
  }

  function status() {
    if (fault) throw fault;
    if (!sample) throw new Error(msg.robot.incomplete);
    return sample;
  }

  function read(data) {
    const now = performance.now();
    deadline ??= now;
    const time = now / 1000;
    if (active && !body) return { time };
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
    return { time, qpos, qvel, torque };
  }

  function sendCommand() {
    if (fault) throw fault;
    send('remote-command', { value: { rows, jaws, hands } });
    return hands;
  }

  function wake() {
    const resolve = resume;
    resume = undefined;
    resolve();
  }

  function stop(cancel = true, disconnected = false) {
    if (resume) {
      clearTimeout(timer);
      wake();
    }
    const owned = active;
    deadline = undefined;
    active = false;
    activation = null;
    endEffector = null;
    jaws = {};
    hands = {};
    fault = null;
    for (const [id, task] of pending) {
      if (!disconnected && (task.op === 'camera' || task.op === 'snapshot')) continue;
      pending.delete(id);
      task.reject(new Error(msg.robot.ended));
    }
    if (owned && !disconnected) return request('commit', { cancel });
  }

  return {
    info,
    status,
    read,
    stop,
    disconnect: () => stop(true, true),
    jointConfig(options) {
      return options ? request('configure', options) : request('snapshot');
    },
    get active() {
      return active;
    },
    joint(name) {
      const row = status().joints[jointIndices.get(name)];
      if (!Number.isFinite(row?.[0])) throw Error(msg.robot.incomplete + ' · ' + name);
      return [row[0], row[1] ?? undefined, row[2] ?? undefined];
    },
    receive(state) {
      sample = state;
      onState?.(state);
    },
    controlEvent(event) {
      if (!active) return;
      if (!fault || event.event === 'standby') fault = new Error(event.error);
    },
    response({ request, result, error }) {
      const task = pending.get(request);
      pending.delete(request);
      if (error) task?.reject(new Error(error));
      else task?.resolve(result);
    },
    async start(kind, handSides, controlBody, selection) {
      if (activation || active) throw new Error(msg.robot.active);
      const grippers = kind === 'gripper',
        wuji = kind === 'wuji_hand2',
        lift = kind === 'lift' && info.lift;
      if (!controlBody && !grippers && !wuji && !lift) throw new Error(msg.robot.handUnsupported);
      body = controlBody;
      const attempt = (activation = Symbol());
      try {
        const names = body ? (selection ?? meta.joints) : [];
        if (names.some((name) => !info.registered_joints.includes(name))) throw Error(msg.robot.mismatch);
        const result = await request('start');
        if (activation !== attempt) throw new Error(msg.robot.ended);
        active = true;
        this.receive(result.state);
        commandRows = names.map((name) => [name, meta.joints.indexOf(name)]);
        rows = Object.fromEntries(names.map((name) => [name, []]));
        if (grippers)
          for (const side of info.grippers) {
            const angle = result.tools['dm_' + side + '_gripper_drive_joint'] ?? sample.grippers[side]?.[0];
            if (!Number.isFinite(angle)) throw Error(msg.robot.incomplete + ' · ' + side);
            jaws[side] = angle;
          }
        hands = Object.fromEntries(
          (wuji ? handSides : []).map((side) => [side, initialHandAngles(status(), side)]),
        );
        endEffector = kind;
        activation = null;
        return result.config;
      } catch (error) {
        if (activation === attempt) await stop();
        throw error;
      }
    },
    lift(height) {
      if (!active || endEffector !== 'lift') throw Error(msg.robot.invalidCommand);
      return request('lift', { height });
    },
    write(command, explicit) {
      if (!active || !body) throw new Error(msg.robot.invalidCommand);
      const width = explicit ? 5 : 4;
      for (const [name, axis] of commandRows) {
        const row = rows[name];
        row.length = width;
        for (let k = 0; k < width; k++) row[k] = command[k][axis];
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
      if (body || !active) throw Error(msg.robot.invalidCommand);
      return sendCommand();
    },
    cycle(dt) {
      const now = performance.now();
      deadline = nextDeadline(deadline ?? now, dt * 1000, now);
      return new Promise((resolve) => {
        resume = resolve;
        timer = setTimeout(wake, deadline - now);
      });
    },
    async preview(name) {
      const frame = await request('camera', { name, preview: true });
      if (!frame) throw Error(name + ': no camera frame');
      return frame;
    },
    async observation(name) {
      const joints = sample && status().joints;
      const q = joints && sources.map((i) => joints[i]?.[0] ?? NaN);
      const frame = await this.camera(name, null, 2);
      if (!frame) throw Error(name + ': no camera frame');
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
