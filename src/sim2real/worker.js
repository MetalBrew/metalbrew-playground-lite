export function createRemote(send, info, meta) {
  const sources = meta.joints.map((name) => info.joints.indexOf(name));
  const available = Object.fromEntries(meta.joints.flatMap((name, i) => sources[i] >= 0 ? [[name, sources[i]]] : []));
  const pending = new Map();
  const sides = ['left', 'right'];
  let jaws = {}, hands = {}, endEffector = null;
  let sample, serial = 0, sequence = 0, interval, lease, activating = false, latest, lastUpdate = 0, lastCommand = 0;

  function request(op, args) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send('remote-request', { request: id, op, args });
    });
  }

  function status() {
    if (!sample || performance.now() - lastUpdate > 150) throw new Error('真机关节反馈已过期');
    return sample;
  }

  async function freshFeedback(ready) {
    const deadline = performance.now() + 750;
    while (performance.now() < deadline) {
      if (sample && performance.now() - lastUpdate <= 150 && sample.joints.every(Boolean)
        && ready(sample)) return sample;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('未收到完整的真机关节与末端反馈');
  }

  function read(data) {
    const snapshot = status(), qpos = Array.from(data.qpos), qvel = Array.from(data.qvel);
    const torque = sources.map((index, i) => {
      const row = snapshot.joints[index];
      if (!row) {
        if (lease) throw new Error(`关节 ${meta.joints[i]} 的反馈已过期`);
        return 0;
      }
      qpos[meta.qadr[i]] = row[0];
      qvel[meta.dofs[i]] = row[1];
      return row[2];
    });
    return { time: snapshot.t, qpos, qvel, torque };
  }

  function sendCommand(rows, feedback = status()) {
    lastCommand = performance.now();
    send('remote-command', { at: performance.timeOrigin + lastCommand, value: { lease, feedback: feedback.t, seq: ++sequence, rows, jaws, hands } });
  }

  function hold() {
    if (!lease || performance.now() - lastCommand < 30) return;
    try {
      const feedback = status();
      const rows = latest.map(([kp, kd, q, , tau], i) => {
        const measured = feedback.joints[i]?.[0];
        if (!Number.isFinite(measured)) throw new Error('真机关节反馈已过期');
        const correction = Math.max(-.15, Math.min(.15, q - measured));
        return [kp, kd, measured + correction, 0, tau];
      });
      sendCommand(rows, feedback);
    } catch (error) {
      stop();
      send('remote-fault', { error: error.message });
    }
  }

  function stop() {
    clearInterval(interval);
    const owned = lease || activating;
    lease = null;
    activating = false;
    latest = null;
    endEffector = null;
    jaws = {};
    hands = {};
    if (owned) send('remote-release');
    for (const task of pending.values()) task.reject(new Error('真机会话已结束'));
    pending.clear();
  }

  return {
    info, status, read, stop, get active() { return !!lease; },
    deviceSnapshot() { return performance.now() - lastUpdate <= 150 ? sample ?? null : null; },
    receive(state) { if (!sample || state.t > sample.t) { sample = state; lastUpdate = performance.now(); } },
    response({ request, result, error }) {
      const task = pending.get(request);
      pending.delete(request);
      if (error) task?.reject(new Error(error)); else task?.resolve(result);
    },
    async start(kind, options = {}) {
      if (Object.keys(available).length !== meta.joints.length) throw new Error('真机与当前模型的关节不匹配');
      const grippers = kind === 'gripper', wuji = kind === 'wuji_hand2';
      if (grippers && !sides.every((side) => info.grippers?.includes(side))) throw new Error('夹爪不可用');
      if (wuji && !Object.keys(options).every((side) => info.wuji_hand2?.includes(side))) throw new Error('Wuji Hand 2 不可用');
      activating = true;
      try {
        let feedback = await freshFeedback((state) => !grippers || sides.every((side) => state.grippers[side]));
        if (!activating) throw new Error('真机会话已结束');
        if (grippers) jaws = Object.fromEntries(sides.map((side) => [side, feedback.grippers[side][0]]));
        const beforeAcquire = feedback.t;
        const token = await request('acquire', { grippers, hands: wuji ? options : {} });
        if (wuji) {
          const connected = Object.keys(options);
          feedback = await freshFeedback((state) => state.t > beforeAcquire && connected.every((side) => state.hands?.[side]?.[0].length === 20 && !state.hands[side][2]));
          hands = Object.fromEntries(connected.filter((side) => options[side].control !== false).map((side) => [side, feedback.hands[side][0]]));
        }
        if (!activating) throw new Error('真机会话已结束');
        lease = token;
        endEffector = kind;
        latest = info.joints.map((name, index) => {
          const i = meta.joints.indexOf(name);
          return [...(i >= 0 ? meta.gains[i] : info.gains[index]), feedback.joints[index][0], 0, 0];
        });
        sendCommand(latest);
        interval = setInterval(hold, 20);
      } catch (error) {
        stop();
        throw error;
      } finally {
        activating = false;
      }
    },
    write(rows) {
      if (!lease || !latest) throw new Error('真机控制会话已结束');
      status();
      sources.forEach((index, i) => { latest[index] = [rows[0][i], rows[1][i], rows[2][i], 0, rows[4][i]]; });
      sendCommand(latest);
    },
    hand(side, value) {
      const key = sides[side];
      if (Object.hasOwn(hands, key) && value.length === 20 && value.every(Number.isFinite)) hands[key] = value;
      else if (Object.hasOwn(jaws, key) && value.length === 1 && Number.isFinite(value[0])) jaws[key] = value[0];
      else throw new Error('末端目标与当前真机会话不匹配');
    },
    handFeedback(side) {
      return this.deviceSnapshot()?.hands?.[sides[side]] ?? [[], [], ''];
    },
    deviceState(side, kind) {
      if ((kind ?? endEffector) === 'wuji_hand2') {
        const row = this.handFeedback(side);
        if (!row || row[2] || row[0].length !== 20) throw new Error(row?.[2] || 'Wuji Hand 2 反馈不可用');
        return row.slice(0, 2);
      }
      const values = status().grippers[sides[side]];
      if (!values) throw new Error('夹爪反馈不可用');
      return [[values[0]], [values[2]]];
    },
    async cycle(dt) {
      await new Promise((resolve) => setTimeout(resolve, dt * 1000));
      status();
    },
    motorFeedback() { return request('motor-feedback'); },
    camera(name, after) { return request('camera', { name, after }); },
  };
}
