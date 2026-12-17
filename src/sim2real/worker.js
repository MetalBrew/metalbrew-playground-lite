import { msg } from '../locales/index.js';
export function createRemote(send, info, meta) {
  const sources = meta.joints.map((name) => info.joints.indexOf(name));
  const pending = new Map();
  const sides = ['left', 'right'];
  let jaws = {}, hands = {}, endEffector = null;
  let sample, serial = 0, lease, activation, latest, fault;
  let body = true, commandRows = [], inputWidth = 0;

  function request(op, args) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send('remote-request', { request: id, op, args });
    });
  }

  function status(checkControl = true) {
    if (checkControl && fault) throw fault;
    if (!sample) throw new Error(msg.robot.incomplete);
    return sample;
  }

  function read(data, checkControl = true) {
    const snapshot = status(checkControl);
    if (checkControl && lease && !body) return { time: snapshot.t };
    const qpos = Array.from(data.qpos), qvel = Array.from(data.qvel);
    const torque = sources.map((index, i) => {
      const row = snapshot.joints[index];
      if (!row) return 0;
      qpos[meta.qadr[i]] = row[0];
      qvel[meta.dofs[i]] = row[1];
      return row[2];
    });
    return { time: snapshot.t, qpos, qvel, torque };
  }

  function sendCommand() {
    send('remote-command', { value: { lease, rows: latest, jaws, hands } });
  }

  function stop() {
    const owned = lease || activation;
    lease = null;
    activation = null;
    latest = null;
    endEffector = null;
    jaws = {};
    hands = {};
    fault = null;
    if (owned) send('remote-release');
    for (const task of pending.values()) task.reject(new Error(msg.robot.ended));
    pending.clear();
  }

  return {
    info, status, read, stop, get active() { return !!lease && !activation; },
    deviceSnapshot() { return sample ?? null; },
    receive(state) {
      if (!Number.isFinite(state.t)) return;
      sample = state;
    },
    controlEvent(event) {
      if (!lease || event.lease !== lease || event.event === 'command-rejected') return;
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
      const connected = wuji ? Object.keys(options) : [];
      body = controlBody;
      const attempt = activation = Symbol();
      try {
        const subset = selection !== null;
        const result = await request(subset ? 'acquire-joints' : body ? 'acquire' : 'acquire-hand', {
          grippers, hands: wuji ? options : {}, joints: body ? selection ?? meta.joints : [],
        });
        if (activation !== attempt) throw new Error(msg.robot.ended);
        lease = subset ? result.lease : result;
        const joints = subset ? result.joints : body ? info.joints : [];
        const controlledJoints = joints.map((name) => info.joints.indexOf(name));
        body = joints.length > 0;
        inputWidth = body ? sources.length : 0;
        commandRows = subset ? joints.map((name, i) => [i, meta.joints.indexOf(name)])
          : body ? sources.map((destination, i) => [destination, i]) : [];
        if (controlledJoints.includes(-1) || commandRows.some(([destination, source]) => destination < 0 || source < 0)) {
          throw new Error(msg.robot.mismatch);
        }
        const feedback = status(false);
        const jointRow = (index) => {
          const row = feedback.joints[index];
          if (!row) throw new Error(msg.robot.incomplete);
          return row;
        };
        if (grippers) jaws = Object.fromEntries(sides.map((side) => {
          const row = feedback.grippers[side];
          if (!row) throw new Error(msg.robot.incomplete);
          return [side, row[0]];
        }));
        hands = Object.fromEntries(connected.filter((side) => options[side].control !== false).map((side) => {
          const [positions, efforts, error] = feedback.hands?.[side] ?? [];
          if (error) throw new Error(error);
          if (positions?.length !== 20 || !positions.every(Number.isFinite) || efforts?.length !== 20) throw new Error(msg.robot.incomplete);
          return [side, positions];
        }));
        endEffector = kind;
        latest = controlledJoints.map((index) => [...info.gains[index], jointRow(index)[0], 0, 0]);
        sendCommand();
      } catch (error) {
        if (activation === attempt) stop();
        throw error;
      } finally {
        if (activation === attempt) activation = null;
      }
    },
    write(rows) {
      if (!lease || rows[2].length !== inputWidth) {
        throw new Error(msg.robot.invalidCommand);
      }
      for (const [index, i] of commandRows) {
        const row = latest[index];
        row[0] = rows[0][i];
        row[1] = rows[1][i];
        row[2] = rows[2][i];
        row[3] = rows[3]?.[i] ?? 0;
        row[4] = rows[4][i];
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
    cycle(dt) {
      if (!body && lease) sendCommand();
      return new Promise((resolve) => setTimeout(resolve, dt * 1000));
    },
    camera(name) { return request('camera', { name }); },
  };
}
