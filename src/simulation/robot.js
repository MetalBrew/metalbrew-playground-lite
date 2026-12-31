const stopTime = 5,
  startTime = 5,
  waistRamp = 5,
  armRamp = 10,
  entryTime = 8,
  rampTime = waistRamp + armRamp;
const cubic = (t) => t * t * (3 - 2 * t);
const stopping = (t) => (1 - t) ** 4 * (1 + t * (4 + t * (10 + 20 * t)));

export function jawGeometry(drive) {
  const angle = drive + 0.309662353589851;
  const rod = Math.asin((0.012947250003 - 0.02752 * Math.sin(angle)) / 0.037815);
  const travel = Math.max(
    0,
    Math.min(0.0525, 0.06375 - 0.02752 * Math.cos(angle) - 0.037815 * Math.cos(rod)),
  );
  return { rod, travel };
}

export function jawLinkage(mj, model, joint) {
  const prefix = mj.mj_id2name(model, 3, joint).slice(0, -'drive_joint'.length);
  const address = (suffix) => model.jnt_qposadr[mj.mj_name2id(model, 3, prefix + suffix + '_joint')];
  const left = address('left_finger'),
    right = address('right_finger');
  const rodLeft = address('left_rod'),
    rodRight = address('right_rod');
  const sign = model.jnt_range[2 * mj.mj_name2id(model, 3, prefix + 'left_finger_joint')] < 0 ? -1 : 1;
  const motor = model.jnt_qposadr[joint];
  return (qpos, drive = qpos[motor]) => {
    qpos[motor] = drive;
    const { rod, travel } = jawGeometry(drive);
    qpos[left] = qpos[right] = sign * travel;
    qpos[rodLeft] = qpos[rodRight] = sign * (rod - drive - 0.120904845217784);
  };
}

export function createRobot(meta, data) {
  const pose = new Float64Array(meta.joints.length);
  const sourceVelocity = new Float64Array(pose.length);
  const hand = (meta.hand_a ?? []).flat();
  const fingers = new Float64Array(hand.length);
  const sample = { position: new Float64Array(pose.length), velocity: new Float64Array(pose.length) };
  let motion, columns, ticks;
  const waist = meta.joints.map((name) => name.startsWith('waist_'));
  const waistTime = waist.includes(true) && waist.includes(false) ? waistRamp : 0;
  const arm = meta.joints.map((name) => (name.startsWith('left_') ? 1 : name.startsWith('right_') ? 2 : 0));
  let state = 'IDLE',
    error;
  let phase = null,
    since = data.time;
  let lowArms = null;
  let config = null,
    changes,
    groups;
  function defaults(i) {
    const [kp, kd] = meta.gains[i];
    return { kp, kd, mode: 'q', compensation_source: 'command' };
  }
  function regroup() {
    const entries = new Map();
    for (let i = 0; i < config.length; i++) {
      const { mode, compensation_source } = config[i];
      const key = mode + compensation_source;
      if (!entries.has(key)) entries.set(key, { mode, source: compensation_source, axes: [] });
      entries.get(key).axes.push(i);
    }
    groups = [...entries.values()];
  }
  function updateGains(commands) {
    if (!changes?.size) return;
    for (const [i, { start, end, time, duration }] of changes) {
      const t = (data.time - time) / duration;
      if (t >= 1) {
        config[i] = end;
        changes.delete(i);
      } else {
        const blend = cubic(t);
        config[i].kp = start.kp + (end.kp - start.kp) * blend;
        config[i].kd = start.kd + (end.kd - start.kd) * blend;
      }
      if (commands) {
        commands[0][i] = config[i].kp;
        commands[1][i] = config[i].kd;
      }
    }
  }
  function capturePose() {
    meta.qadr.forEach((q, i) => {
      pose[i] = data.qpos[q];
      sourceVelocity[i] = data.qvel[meta.dofs[i]];
    });
    hand.forEach((id, i) => {
      fingers[i] = data.ctrl[id];
    });
  }
  capturePose();
  function bindIdle(trajectory) {
    motion = trajectory;
    columns = meta.joints.map((name) => motion.joints.indexOf(name));
    if (columns.includes(-1)) throw Error('OS idle motion does not match robot joints');
    ticks = Math.round(motion.frames / (motion.fps * meta.dt));
  }
  function sampleIdle(elapsed, blend = 1) {
    const frame = ((Math.round(elapsed / meta.dt) % ticks) * motion.frames) / ticks;
    const left = Math.floor(frame),
      right = (left + 1) % motion.frames,
      f = frame - left;
    const width = motion.joints.length;
    const scale = motion.frames / (ticks * motion.fps * meta.dt);
    const { position, velocity } = sample;
    for (let i = 0; i < columns.length; i++) {
      const a = left * width + columns[i],
        b = right * width + columns[i];
      position[i] = motion.position[a] * (1 - f) + motion.position[b] * f;
      velocity[i] = (motion.velocity[a] * (1 - f) + motion.velocity[b] * f) * scale;
    }
    const ends = motion[meta.end_effector];
    const stride = ends ? ends.length / motion.frames : 0;
    for (let i = 0; i < hand.length; i++) {
      const target = ends[left * stride + i] * (1 - f) + ends[right * stride + i] * f;
      data.ctrl[hand[i]] = fingers[i] + blend * (target - fingers[i]);
    }
    return sample;
  }
  function enter(next, nextPhase = null) {
    if (state === next && phase === nextPhase) return;
    changes = config = groups = null;
    state = next;
    phase = nextPhase;
    rebase();
  }
  function rebase() {
    since = data.time;
    lowArms = null;
    capturePose();
  }
  return {
    initialize(trajectory, mj, model) {
      bindIdle(trajectory);
      const first = sampleIdle(0);
      meta.qadr.forEach((q, i) => {
        data.qpos[q] = first.position[i];
      });
      if (meta.end_effector === 'gripper')
        hand.forEach((id) => jawLinkage(mj, model, model.actuator_trnid[2 * id])(data.qpos, data.ctrl[id]));
      else
        (meta.hand_q ?? []).flat().forEach((q, i) => {
          data.qpos[q] = data.ctrl[hand[i]];
        });
      rebase();
    },
    checkpoint() {
      return { state, phase, error, since, lowArms, config, changes, pose, sourceVelocity, fingers };
    },
    restore(saved) {
      ({ state, phase, error, since, lowArms, config, changes } = saved);
      if (config) regroup();
      pose.set(saved.pose);
      sourceVelocity.set(saved.sourceVelocity);
      if (saved.fingers.length === fingers.length) fingers.set(saved.fingers);
    },
    get phase() {
      return phase;
    },
    get hold() {
      return pose;
    },
    get config() {
      return config;
    },
    get groups() {
      return groups;
    },
    snapshot() {
      if (!config) return null;
      return Object.fromEntries(
        meta.joints.map((name, i) => {
          const change = changes.get(i);
          return [name, { ...(change?.end ?? config[i]), transitioning: !!change }];
        }),
      );
    },
    configure(options, position) {
      if (!config) throw Error('Joint control unavailable');
      const axes = options.joints.map((name, j) => {
        const i = meta.joints.indexOf(name);
        if (i < 0) throw Error('Unknown joint: ' + name);
        const start = config[i],
          target = changes.get(i)?.end ?? start,
          end = options.reset
            ? defaults(i)
            : {
                kp: options.kp?.[j] ?? target.kp,
                kd: options.kd?.[j] ?? target.kd,
                mode: options.mode ?? target.mode,
                compensation_source: options.compensation_source ?? target.compensation_source,
              };
        return { i, start, end };
      });
      for (const { i, start, end } of axes) {
        if (options.target === 'measured' || start.kp === 0) pose[i] = position[i] = data.qpos[meta.qadr[i]];
        if (options.transition) {
          changes.set(i, { start, end, time: data.time, duration: options.transition });
          config[i] = { ...end, kp: start.kp, kd: start.kd };
        } else {
          changes.delete(i);
          config[i] = end;
        }
      }
      regroup();
    },
    get state() {
      return state;
    },
    start() {
      if (state === 'RUN') return true;
      if (state !== 'IDLE') return false;
      enter('RUN');
      changes = new Map();
      config = meta.joints.map((_, i) => defaults(i));
      regroup();
      return true;
    },
    exit() {
      if (state === 'RUN') enter('IDLE', 'return_idle');
    },
    rebase,
    idle(trajectory) {
      if (state !== 'STBY') return;
      bindIdle(trajectory);
      enter('BUSY', 'ramp_up');
    },
    standby() {
      if (state === 'IDLE') enter('BUSY', 'ramp_down');
    },
    fault(message) {
      error = message;
      enter('FAULT');
    },
    status(period, task = null) {
      const interval = task && task !== 'teleop' ? period : meta.dt;
      const hz = state !== 'STBY' && state !== 'FAULT' && interval > 0 ? Math.round(1 / interval) : null;
      const application = state === 'RUN' ? 'playground' : null;
      return { state, phase, application, task, elapsed: Math.max(0, data.time - since), hz, error };
    },
    update(commands) {
      updateGains(commands);
      const elapsed = data.time - since;
      if (phase === 'ramp_down' && elapsed >= stopTime) enter('STBY');
      if (phase === 'ramp_up' && elapsed >= rampTime) enter('IDLE');
      if (phase === 'return_idle') {
        if (elapsed >= startTime) {
          enter('IDLE');
          return sampleIdle(0);
        }
        const t = elapsed / startTime,
          u = 1 - t;
        const blend = stopping(u);
        const target = sampleIdle(0, blend).position;
        const weight = cubic(t),
          rate = (6 * t * u) / startTime;
        for (let i = 0; i < pose.length; i++) {
          const delta = target[i] - pose[i];
          sample.position[i] = pose[i] + weight * delta + startTime * t * u * u * sourceVelocity[i];
          sample.velocity[i] = rate * delta + sourceVelocity[i] * u * (1 - 3 * t);
        }
        return sample;
      }
      return state === 'IDLE' ? sampleIdle(motion.time?.() ?? data.time - since) : null;
    },
    ramp(applied) {
      if (state !== 'BUSY') return 0;
      const elapsed = data.time - since,
        down = phase === 'ramp_down';
      if (!down && lowArms === null && elapsed >= waistTime) {
        const table = data.xpos[3 * meta.base + 2] + motion.desk;
        lowArms = 0;
        meta.wrists.forEach((body, i) => {
          if (data.xpos[3 * body + 2] < table) lowArms |= 1 << i;
        });
        meta.qadr.forEach((q, i) => {
          if (!waist[i]) pose[i] = data.qpos[q];
        });
      }
      const duration = rampTime - waistTime - (lowArms ? entryTime : 0);
      const last = Math.min(1, Math.max(0, (elapsed - waistTime) / duration));
      const waistGain = waistTime ? cubic(Math.min(1, elapsed / waistTime)) : 0;
      const frameRate = motion.entry / entryTime;
      const frame = lowArms ? Math.max(0, elapsed - (rampTime - entryTime)) * frameRate : 0;
      const left = Math.min(Math.floor(frame), motion.entry - 1);
      const fraction = frame - left;
      const rate = (6 * last * (1 - last)) / duration;
      const gain = down ? stopping(elapsed / stopTime) : cubic(last);
      if (!down) sampleIdle(0, gain);
      for (let i = 0; i < pose.length; i++) {
        const dof = meta.dofs[i],
          [kp, kd] = meta.gains[i];
        const scale = !down && waist[i] && waistTime ? waistGain : gain;
        const lifting = lowArms & arm[i];
        if (lifting) {
          const a = left * motion.joints.length + columns[i],
            b = a + motion.joints.length;
          sample.position[i] = motion.entryPosition[a] * (1 - fraction) + motion.entryPosition[b] * fraction;
          sample.velocity[i] = motion.entryVelocity[a] * (1 - fraction) + motion.entryVelocity[b] * fraction;
        }
        const delta = down ? 0 : sample.position[i] - pose[i];
        const target = pose[i] + scale * delta;
        const speed =
          lifting && last === 1 ? sample.velocity[i] * (frameRate / motion.fps) : waist[i] ? 0 : delta * rate;
        const torque =
          scale * (kp * (target - data.qpos[meta.qadr[i]]) + data.qfrc_bias[dof]) +
          (down ? 1 : scale) * kd * (speed - data.qvel[dof]);
        const [min, max] = meta.torque_limits[i];
        applied[dof] += Math.max(min, Math.min(max, torque));
      }
      return gain;
    },
  };
}

export function servoPower(model, actuators) {
  const servos = actuators.map((id) => {
    const i = id * 10;
    return {
      i,
      gain: model.actuator_gainprm[i],
      kp: model.actuator_biasprm[i + 1],
      kd: model.actuator_biasprm[i + 2],
    };
  });
  return (scale) => {
    const gain = model.actuator_gainprm,
      bias = model.actuator_biasprm;
    for (const servo of servos) {
      gain[servo.i] = servo.gain * scale;
      bias[servo.i + 1] = servo.kp * scale;
      bias[servo.i + 2] = servo.kd * scale;
    }
  };
}
