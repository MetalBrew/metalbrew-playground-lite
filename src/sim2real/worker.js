import { msg } from '../language.js';
export function createRemote(send, info, meta, { releaseOnStartError = true } = {}) {
  const sources = meta.joints.map((name) => info.joints.indexOf(name));
  const pending = new Map();
  const sides = ['left', 'right'];
  let jaws = {}, hands = {}, endEffector = null;
  let sample, serial = 0, sequence = 0, lease, activation, latest, lastUpdate = 0, fault, rejection;
  let body = true, controlled = new Set(), commandRows = [], inputWidth = 0;

  function request(op, args) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send('remote-request', { request: id, op, args });
    });
  }

  function status(checkControl = true, requireFresh = true) {
    if (checkControl && fault) throw fault;
    if (!sample || performance.now() - lastUpdate > 150) {
      if (requireFresh) throw new Error(msg.robot.stale);
      return;
    }
    return sample;
  }

  async function freshFeedback(attempt, ready) {
    const deadline = performance.now() + 750;
    while (activation === attempt && performance.now() < deadline) {
      if (fault) throw fault;
      if (sample && performance.now() - lastUpdate <= 150 && ready(sample)) return sample;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (activation !== attempt) throw new Error(msg.robot.ended);
    throw new Error(msg.robot.incomplete);
  }

  function read(data, checkControl = true) {
    const snapshot = status(checkControl);
    if (checkControl && lease && !body) return { time: snapshot.t };
    const qpos = Array.from(data.qpos), qvel = Array.from(data.qvel);
    const torque = sources.map((index, i) => {
      const row = snapshot.joints[index];
      if (!row) {
        if (checkControl && lease && controlled.has(index)) throw new Error(msg.robot.staleJoint(meta.joints[i]));
        return 0;
      }
      qpos[meta.qadr[i]] = row[0];
      qvel[meta.dofs[i]] = row[1];
      return row[2];
    });
    return { time: snapshot.t, qpos, qvel, torque };
  }

  function sendCommand(rows, feedback = status()) {
    send('remote-command', { value: { lease, feedback: feedback.t, seq: ++sequence, rows, jaws, hands } });
  }

  function stop({ release = true } = {}) {
    const owned = lease || activation;
    lease = null;
    activation = null;
    latest = null;
    endEffector = null;
    jaws = {};
    hands = {};
    fault = null;
    rejection = null;
    if (owned && release) send('remote-release');
    for (const task of pending.values()) task.reject(new Error(msg.robot.ended));
    pending.clear();
  }

  return {
    info, status, read, stop, get active() { return !!lease && !activation; },
    deviceSnapshot() { return performance.now() - lastUpdate <= 150 ? sample ?? null : null; },
    receive(state) { if (!sample || state.t > sample.t) { sample = state; lastUpdate = performance.now(); } },
    controlEvent(event) {
      if (!lease || event.lease !== lease) return;
      if (event.event === 'command-rejected') rejection = event.error;
      else if (!fault || event.event === 'standby') fault = new Error(event.error);
    },
    get rejection() { return rejection; },
    response({ request, result, error }) {
      const task = pending.get(request);
      pending.delete(request);
      if (error) task?.reject(new Error(error)); else task?.resolve(result);
    },
    async start(kind, options = {}, controlBody = true, { available = false, joints: selection = null, prime = true } = {}) {
      if (lease || activation) throw new Error(msg.robot.active);
      if (info.controlAllowed === false) throw new Error(msg.robot.wifi);
      const grippers = kind === 'gripper', wuji = kind === 'wuji_hand2';
      if (!controlBody && (!wuji || !info.wuji_hand2_standalone)) throw new Error(msg.robot.handUnsupported);
      let connected = wuji ? Object.keys(options) : [];
      body = controlBody;
      const attempt = activation = Symbol();
      try {
        const beforeAcquire = sample?.t ?? -Infinity;
        const subset = available || selection !== null;
        const result = await request(available ? 'acquire-motion' : selection !== null ? 'acquire-joints' : body ? 'acquire' : 'acquire-hand', {
          grippers, hands: wuji ? options : {}, joints: body ? selection ?? meta.joints : [],
        });
        if (activation !== attempt) throw new Error(msg.robot.ended);
        lease = subset ? result.lease : result;
        const joints = subset ? result.joints : body ? info.joints : [];
        const controlledJoints = joints.map((name) => info.joints.indexOf(name));
        controlled = new Set(controlledJoints);
        if (available) connected = result.hands;
        body = joints.length > 0;
        inputWidth = available ? joints.length : body ? sources.length : 0;
        commandRows = available ? joints.map((_, i) => [i, i])
          : selection !== null ? joints.map((name, i) => [i, meta.joints.indexOf(name)])
          : body ? sources.map((destination, i) => [destination, i]) : [];
        if (controlledJoints.includes(-1) || commandRows.some(([destination, source]) => destination < 0 || source < 0)) {
          throw new Error(msg.robot.mismatch);
        }
        const feedback = await freshFeedback(attempt, (state) => {
          if (state.t <= beforeAcquire || controlledJoints.some((index) => state.joints[index]?.[3] !== 1)
            || (grippers && !sides.every((side) => state.grippers[side]?.[3] === 1))) return false;
          return connected.every((side) => {
            const [positions, efforts, error] = state.hands?.[side] ?? [];
            if (error) throw new Error(error);
            return positions?.length === 20 && positions.every(Number.isFinite) && efforts?.length === 20;
          });
        });
        if (activation !== attempt) throw new Error(msg.robot.ended);
        if (grippers) jaws = Object.fromEntries(sides.map((side) => [side, feedback.grippers[side][0]]));
        hands = Object.fromEntries(connected.filter((side) => options[side].control !== false).map((side) => [side, feedback.hands[side][0]]));
        endEffector = kind;
        latest = controlledJoints.map((index) => [...info.gains[index], feedback.joints[index][0], 0, 0]);
        if (prime) sendCommand(latest);
        return { joints, hands: connected };
      } catch (error) {
        if (activation === attempt) stop({ release: releaseOnStartError });
        throw error;
      } finally {
        if (activation === attempt) activation = null;
      }
    },
    write(rows, feedback = status()) {
      if (!lease || rows[2].length !== inputWidth) {
        throw new Error(msg.robot.invalidCommand);
      }
      commandRows.forEach(([index, i]) => { latest[index] = [rows[0][i], rows[1][i], rows[2][i], rows[3]?.[i] ?? 0, rows[4][i]]; });
      sendCommand(latest, feedback);
    },
    hand(side, value) {
      const key = sides[side];
      if (Object.hasOwn(hands, key) && value.length === 20 && value.every(Number.isFinite)) hands[key] = value;
      else if (Object.hasOwn(jaws, key) && value.length === 1 && Number.isFinite(value[0])) jaws[key] = value[0];
      else throw new Error(msg.robot.invalidTarget);
    },
    handFeedback(side) {
      return this.deviceSnapshot()?.hands?.[sides[side]] ?? [[], [], ''];
    },
    deviceState(side, kind) {
      if ((kind ?? endEffector) === 'wuji_hand2') {
        const row = this.handFeedback(side);
        if (!row || row[2] || row[0].length !== 20) throw new Error(row?.[2] || msg.robot.noHand);
        return row.slice(0, 2);
      }
      const values = status().grippers[sides[side]];
      if (!values) throw new Error(msg.robot.noGripper);
      return [[values[0]], [values[2]]];
    },
    async cycle(dt) {
      if (!body && lease) sendCommand(latest);
      await new Promise((resolve) => setTimeout(resolve, dt * 1000));
      status();
    },
    motorFeedback() { return request('motor-feedback'); },
    camera(name, after) { return request('camera', { name, after }); },
  };
}
