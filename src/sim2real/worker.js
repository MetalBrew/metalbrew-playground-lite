import { msg } from '../locales/index.js';
export function createRemote(send, info, meta) {
  const sources = meta.joints.map((name) => info.joints.indexOf(name));
  const pending = new Map();
  const sides = ['left', 'right'];
  let jaws = {}, hands = {}, endEffector = null;
  let collecting, received, started;
  let sample, serial = 0, lease, activation, fault;
  let body = true, commandRows, rows;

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
    if (row?.[0]?.length !== 20 || !row[0].every(Number.isFinite)) throw new Error(msg.robot.noHand + ' · ' + side);
    return row;
  }

  function read(data) {
    const snapshot = status();
    started = performance.now();
    if (lease && !body) return { time: snapshot.t };
    const qpos = Array.from(data.qpos), qvel = Array.from(data.qvel), torque = new Array(sources.length);
    for (let i = 0; i < sources.length; i++) {
      const row = snapshot.joints[sources[i]];
      qpos[meta.qadr[i]] = row?.[0] ?? NaN;
      qvel[meta.dofs[i]] = row?.[1] ?? NaN;
      torque[i] = row?.[2] ?? NaN;
    }
    return { time: snapshot.t, qpos, qvel, torque };
  }

  function sendCommand() {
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
    info, status, read, stop,
    snapshot() {
      return { ...status(), age: (performance.now() - received) / 1000 };
    },
    get active() { return !!lease && !activation; },
    joint(name) { return jointRow(status(), info.joints.indexOf(name)).slice(0, 3); },
    receive(state) {
      if (!Number.isFinite(state.t) || state.t <= sample?.t) return;
      received = performance.now();
      sample = state;
      collecting?.push(state);
    },
    controlEvent(event) {
      if (!lease || event.lease !== lease) return;
      if (!fault || event.event === 'standby') fault = new Error(event.error);
    },
    response({ request, result, error }) {
      const task = pending.get(request);
      pending.delete(request);
      if (error) task?.reject(new Error(error)); else task?.resolve(result);
    },
    async start(kind, options, controlBody, selection) {
      if (activation) throw new Error(msg.robot.active);
      if (lease) { status(); stop(); }
      if (info.controlAllowed === false) throw new Error(msg.robot.wifi);
      const grippers = kind === 'gripper', wuji = kind === 'wuji_hand2';
      if (!controlBody && !grippers && (!wuji || !info.wuji_hand2_standalone)) throw new Error(msg.robot.handUnsupported);
      body = controlBody;
      const attempt = activation = Symbol();
      try {
        const subset = selection !== null;
        const result = await request(subset ? 'acquire-joints' : body ? 'acquire' : 'acquire-hand', {
          grippers, hands: wuji ? options : {}, joints: body ? selection ?? meta.joints : [],
        });
        if (activation !== attempt) throw new Error(msg.robot.ended);
        lease = result.lease;
        this.receive(result.state);
        const feedback = status();
        commandRows = result.joints.map(name => meta.joints.indexOf(name));
        if (commandRows.includes(-1)) throw new Error(msg.robot.mismatch);
        rows = new Array(commandRows.length);
        if (grippers) for (const side of info.grippers) {
          const q = result.jaws?.[side] ?? feedback.grippers?.[side]?.[0];
          if (Number.isFinite(q)) jaws[side] = q;
        }
        hands = Object.fromEntries(result.hands.map(side => [side, handRow(feedback, side)[0]]));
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
      if (Object.hasOwn(hands, key) && value.length === 20 && value.every(Number.isFinite)) hands[key] = value;
      else if (endEffector === 'gripper' && info.grippers.includes(key) && value.length === 1 && Number.isFinite(value[0])) jaws[key] = value[0];
      else throw new Error(msg.robot.invalidTarget);
    },
    jawTargets() { return sides.map(side => jaws[side] ?? NaN); },
    handFeedback(side) {
      const row = status().hands?.[sides[side]];
      if (!row) throw new Error(msg.robot.noHand);
      return row;
    },
    deviceState(side, kind) {
      if ((kind ?? endEffector) === 'wuji_hand2') {
        const [positions, efforts] = handRow(status(), sides[side]);
        return [positions, efforts?.length === 20 ? efforts : Array(20).fill(NaN)];
      }
      const values = status().grippers?.[sides[side]];
      return [[values?.[0] ?? NaN], [values?.[2] ?? NaN]];
    },
    cycle(dt) {
      if (!body && lease) sendCommand();
      const remaining = started + dt * 1000 - performance.now();
      return new Promise(resolve => setTimeout(resolve, remaining));
    },
    async observation(name) {
      const first = await request('camera', { name, after: null, timeout: 2 });
      if (!first) return first;
      if (!sample) return { ...first, sync: 'missing-state' };
      const samples = [status()];
      collecting = samples;
      try {
        const frame = await request('camera', { name, after: first.sequence, timeout: 2 });
        if (!frame) return null;
        const interval = [samples[0].t, samples.at(-1).t];
        const states = samples.map(s => sources.map(i => s.joints[i]?.[0]));
        if (states.length < 2 || !states.every(q => q.every(Number.isFinite))) {
          return { ...frame, sync: 'missing-state', interval };
        }
        return { ...frame, states, interval };
      } finally { collecting = null; }
    },
    camera(name, after, timeout) { return request('camera', { name, after, timeout }); },
  };
}
