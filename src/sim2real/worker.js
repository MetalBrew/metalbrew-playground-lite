import { msg } from '../locales/index.js';
export function createRemote(send, info, meta) {
  const sources = meta.joints.map((name) => info.joints.indexOf(name));
  const pending = new Map();
  const qpos = [],
    qvel = [],
    torque = new Array(sources.length);
  const sides = ['left', 'right'];
  let jaws = {},
    hands = {},
    endEffector = null;
  let started;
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

  function handRow(snapshot, side) {
    const row = snapshot.hands?.[side];
    if (row?.[2]) throw new Error(row[2]);
    if (
      row?.[0]?.length !== 20 ||
      row[1]?.length !== 20 ||
      !row[0].every(Number.isFinite) ||
      !row[1].every(Number.isFinite)
    )
      throw new Error(msg.robot.noHand + ' · ' + side);
    return row;
  }

  function read(data) {
    const snapshot = status();
    started = performance.now();
    const time = started / 1000;
    if (lease && !body) return { time };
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
    send('remote-command', { value: { lease, rows, jaws, hands } });
  }

  function stop() {
    const owned = lease;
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
      return jointRow(status(), info.joints.indexOf(name)).slice(0, 3);
    },
    receive(state) {
      if (!Number.isFinite(state.t) || state.t <= sample?.t) return;
      sample = state;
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
      if (info.controlAllowed === false) throw new Error(msg.robot.wifi);
      const grippers = kind === 'gripper',
        wuji = kind === 'wuji_hand2';
      if (!controlBody && !grippers && !wuji) throw new Error(msg.robot.handUnsupported);
      body = controlBody;
      const attempt = (activation = Symbol());
      try {
        const subset = selection !== null;
        const result = await request(subset ? 'acquire-joints' : body ? 'acquire' : 'acquire-hand', {
          grippers,
          hands: wuji ? options : {},
          joints: body ? (selection ?? meta.joints) : [],
        });
        if (activation !== attempt) throw new Error(msg.robot.ended);
        lease = result.lease;
        this.receive(result.state);
        const feedback = status();
        commandRows = result.joints.map((name) => meta.joints.indexOf(name));
        if (commandRows.includes(-1)) throw new Error(msg.robot.mismatch);
        rows = new Array(commandRows.length);
        if (grippers)
          for (const side of info.grippers) {
            const q = result.jaws[side] ?? feedback.grippers[side]?.[0];
            if (!Number.isFinite(q)) throw Error(msg.robot.incomplete);
            jaws[side] = q;
          }
        hands = Object.fromEntries(result.hands.map((side) => [side, handRow(feedback, side)[0]]));
        endEffector = kind;
        activation = null;
      } catch (error) {
        if (activation === attempt) stop();
        throw error;
      }
    },
    write(positions) {
      if (!lease || !body || positions.length !== sources.length) throw new Error(msg.robot.invalidCommand);
      for (let i = 0; i < commandRows.length; i++) {
        const q = positions[commandRows[i]];
        if (!Number.isFinite(q)) throw new Error(msg.robot.invalidCommand);
        rows[i] = q;
      }
      sendCommand();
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
      ) {
        jaws[key] = value[0];
      } else throw new Error(msg.robot.invalidTarget);
    },
    jawTargets() {
      return sides.map((side) => jaws[side] ?? NaN);
    },
    handFeedback(side) {
      return handRow(status(), sides[side]);
    },
    deviceState(side, kind) {
      if ((kind ?? endEffector) === 'wuji_hand2') {
        const [positions, efforts] = handRow(status(), sides[side]);
        return [positions, efforts];
      }
      const values = status().grippers?.[sides[side]];
      return [[values?.[0] ?? NaN], [values?.[2] ?? NaN]];
    },
    sendTools() {
      if (body || !lease) throw Error(msg.robot.invalidCommand);
      sendCommand();
    },
    cycle(dt) {
      const remaining = started + dt * 1000 - performance.now();
      if (remaining > 0) return new Promise((resolve) => setTimeout(resolve, remaining));
    },
    async observation(name) {
      const frame = await this.camera(name, null, 2);
      if (!frame) throw Error('Camera unavailable');
      const joints = sample && status().joints;
      const q = joints && sources.map((i) => joints[i]?.[0]);
      return q?.every(Number.isFinite) ? { ...frame, q } : { ...frame, sync: 'missing-state' };
    },
    camera(name, after, timeout) {
      return request('camera', { name, after, timeout });
    },
  };
}
