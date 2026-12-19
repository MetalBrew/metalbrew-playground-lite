import { msg } from '../locales/index.js';
export function createRemote(send, info, meta) {
  const sources = meta.joints.map((name) => info.joints.indexOf(name));
  const pending = new Map();
  const sides = ['left', 'right'];
  let jaws = {}, hands = {}, endEffector = null;
  let sample, serial = 0, lease, activation, latest, fault;
  let body = true, commandRows = [], controlled = [];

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
    if (!row || !Number.isFinite(row[0]) || !Number.isFinite(row[1]) || !Number.isFinite(row[2])) throw new Error(msg.robot.incomplete);
    return row;
  }

  function copyJoints(snapshot, qpos, qvel, torque) {
    for (let i = 0; i < sources.length; i++) {
      const row = snapshot.joints[sources[i]];
      if (!row && !torque) continue;
      qpos[meta.qadr[i]] = row?.[0] ?? NaN;
      qvel[meta.dofs[i]] = row?.[1] ?? NaN;
      if (torque) torque[i] = row?.[2] ?? NaN;
    }
  }

  function read(data) {
    const snapshot = status();
    if (lease && !body) return { time: snapshot.t };
    if (lease) for (const index of controlled) jointRow(snapshot, index);
    const qpos = Array.from(data.qpos), qvel = Array.from(data.qvel), torque = new Array(sources.length);
    copyJoints(snapshot, qpos, qvel, torque);
    return { time: snapshot.t, qpos, qvel, torque };
  }

  function sendCommand() {
    send('remote-command', { value: { lease, rows: latest, jaws, hands } });
  }

  function stop() {
    const owned = lease;
    lease = null;
    activation = null;
    latest = null;
    endEffector = null;
    jaws = {};
    hands = {};
    fault = null;
    if (owned) send('remote-release', { lease: owned });
    for (const task of pending.values()) task.reject(new Error(msg.robot.ended));
    pending.clear();
  }

  return {
    info, status, read, stop, get active() { return !!lease && !activation; },
    preview(data) {
      if (sample) copyJoints(sample, data.qpos, data.qvel);
      return sample;
    },
    joint(name) { return jointRow(status(), info.joints.indexOf(name)).slice(0, 3); },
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
      if (error) task?.reject(new Error(error)); else task?.resolve(result);
    },
    async start(kind, options, controlBody, selection) {
      if (lease || activation) throw new Error(msg.robot.active);
      if (info.controlAllowed === false) throw new Error(msg.robot.wifi);
      const grippers = kind === 'gripper', wuji = kind === 'wuji_hand2';
      if (!controlBody && (!wuji || !info.wuji_hand2_standalone)) throw new Error(msg.robot.handUnsupported);
      body = controlBody;
      const attempt = activation = Symbol();
      try {
        const subset = selection !== null;
        const result = await request(subset ? 'acquire-joints' : body ? 'acquire' : 'acquire-hand', {
          grippers, hands: wuji ? options : {}, joints: body ? selection ?? meta.joints : [],
        });
        if (activation !== attempt) throw new Error(msg.robot.ended);
        lease = result.lease;
        const { joints } = result;
        controlled = joints.map((name) => info.joints.indexOf(name));
        body = joints.length > 0;
        commandRows = subset ? joints.map((name, i) => [i, meta.joints.indexOf(name)])
          : body ? meta.joints.map((name, i) => [joints.indexOf(name), i]) : [];
        if (controlled.includes(-1) || commandRows.some(([destination, source]) => destination < 0 || source < 0)) {
          throw new Error(msg.robot.mismatch);
        }
        const feedback = status();
        if (wuji) feedback.hands = result.hand_feedback;
        if (grippers) jaws = Object.fromEntries(sides.map((side) => {
          const row = feedback.grippers[side];
          if (!Number.isFinite(row?.[0])) throw new Error(msg.robot.incomplete);
          return [side, row[0]];
        }));
        hands = Object.fromEntries(result.hands.map((side) => {
          const [positions, efforts, error] = feedback.hands?.[side] ?? [];
          if (error) throw new Error(error);
          if (positions?.length !== 20 || !positions.every(Number.isFinite) || efforts?.length !== 20 || !efforts.every(Number.isFinite)) throw new Error(msg.robot.incomplete);
          return [side, positions];
        }));
        endEffector = kind;
        latest = controlled.map((index) => jointRow(feedback, index)[0]);
        sendCommand();
        activation = null;
      } catch (error) {
        if (activation === attempt) stop();
        throw error;
      }
    },
    write(positions) {
      if (!lease || !body || positions.length !== sources.length) throw new Error(msg.robot.invalidCommand);
      for (const [destination, source] of commandRows) {
        if (!Number.isFinite(positions[source])) throw new Error(msg.robot.invalidCommand);
        latest[destination] = positions[source];
      }
      sendCommand();
    },
    hand(side, value) {
      const key = sides[side];
      if (Object.hasOwn(hands, key) && value.length === 20 && value.every(Number.isFinite)) hands[key] = value;
      else if (Object.hasOwn(jaws, key) && value.length === 1 && Number.isFinite(value[0])) jaws[key] = value[0];
      else throw new Error(msg.robot.invalidTarget);
    },
    handFeedback(side) {
      const row = status().hands?.[sides[side]];
      if (!row) throw new Error(msg.robot.noHand);
      return row;
    },
    deviceState(side, kind) {
      if ((kind ?? endEffector) === 'wuji_hand2') {
        const row = this.handFeedback(side);
        if (row[2] || row[0].length !== 20 || row[1].length !== 20) throw new Error(row[2] || msg.robot.noHand);
        return row.slice(0, 2);
      }
      const values = status().grippers[sides[side]];
      if (!values) throw new Error(msg.robot.noGripper);
      return [[values[0]], [values[2]]];
    },
    cycle(dt) {
      if (!body && lease) sendCommand();
      return new Promise((resolve) => setTimeout(resolve, dt * 1000));
    },
    camera(name, after, timeout) { return request('camera', { name, after, timeout }); },
  };
}
