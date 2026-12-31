import { cameraEnabled } from '../../workspace/rua-capabilities.js';
import { evidenceStore } from './evidence.js';
import { seconds, sessionClock, wallTime } from './clock.js';
import { motionRecording } from './recording.js';

export function gripCurve({ window_s, drop_m, closed_m }, target) {
  const history = [];
  let phase = target == null ? 'watching' : 'settling';
  let baseline, prior, stable;
  const band = Math.min(drop_m / 4, 0.00025);
  function command(goal, active) {
    target = goal;
    phase = active ? 'commanded' : 'settling';
    baseline = prior = stable = undefined;
  }
  function settled(time, width, previous) {
    if (
      !stable ||
      time - previous > 0.15 ||
      Math.max(stable.high, width) - Math.min(stable.low, width) > band
    ) {
      stable = { since: time, low: width, high: width, count: 1 };
      return false;
    }
    stable.low = Math.min(stable.low, width);
    stable.high = Math.max(stable.high, width);
    stable.count++;
    return stable.count >= 3 && seconds(time - stable.since) >= 0.12;
  }
  function narrowing() {
    phase = 'narrowing';
    stable = undefined;
  }
  function motionDrop(width, delta) {
    if (phase !== 'settled' && phase !== 'watching') return false;
    const drop = baseline == null ? -(delta ?? 0) : baseline - width;
    if (drop < drop_m) return false;
    narrowing();
    return true;
  }
  function sample({ time, width_m, effort }) {
    const previous = history.at(-1)?.time;
    if (!Number.isFinite(time) || time <= previous) return;
    history.push({ time, width_m, effort });
    while (history[0].time < time - window_s || history.length > 512) history.shift();
    let warning, alert, drop = null;
    if (width_m == null) {
      stable = undefined;
      warning = 'feedback_missing';
    } else if (phase === 'settling' || phase === 'narrowing') {
      if (settled(time, width_m, previous)) {
        phase = 'settled';
        baseline = (stable.low + stable.high) / 2;
        stable = undefined;
      }
    }
    if (width_m != null && phase !== 'commanded' && phase !== 'settling') {
      const rows = baseline == null ? history.slice(history.findLastIndex((p) => p.width_m == null) + 1) : null;
      drop = (baseline ?? rows[0].width_m) - width_m;
      if (width_m <= closed_m) warning = 'closed';
      else if (phase === 'narrowing') warning = 'closing_trend';
      else if (drop >= drop_m) {
        if (!rows) warning = 'closing_trend';
        else if (rows.length >= 3) {
          const falling = rows.filter((p, i) => i && p.width_m < rows[i - 1].width_m).length;
          if (falling >= (rows.length - 1) * 0.6 || rows.at(-3).width_m - width_m >= drop_m)
            warning = 'closing_trend';
        }
      }
    }
    if (warning !== prior && !(phase === 'narrowing' && warning === 'closing_trend')) {
      alert = warning;
      if (alert === 'closing_trend' || (alert === 'closed' && (baseline == null || baseline > closed_m)))
        narrowing();
    }
    prior = warning;
    return {
      value: { time, width_m, effort, phase, target, baseline_m: baseline, drop_m: drop, warning: warning ?? null },
      alert,
    };
  }
  return { history, sample, command, motionDrop };
}

const digits = ['thumb', 'index', 'middle', 'ring', 'little'];

export function handCurve({ fingers, window_s, drop_m, error_rad }, empty) {
  if (!Array.isArray(fingers) || !fingers.length || !fingers.every((f) => digits.includes(f)))
    throw Error('Expected a selection of thumb, index, middle, ring, little');
  const selected = [...new Set(fingers)];
  const indices = selected.map((finger) => digits.indexOf(finger));
  const history = [];
  let reference,
    since,
    previous,
    contacts = [],
    prior;
  function sample({ time, angles, effort, target, tips }) {
    if (!Number.isFinite(time) || time <= history.at(-1)?.time) return;
    const point = { time, gaps_m: {}, error_rad: {}, effort: {} };
    const warnings = [];
    const matched =
      empty && target && angles && tips &&
      target.length === empty.target.length &&
      target.every((q, i) => Math.abs(q - empty.target[i]) <= 0.001);
    if (empty) point.calibrated = !!matched;
    if (matched) {
      point.excess_rad = {};
      point.extra_gap_m = {};
    }

    const commands = target ?? [];
    for (let k = 0; k < selected.length; k++) {
      const finger = selected[k];
      const index = indices[k];
      const start = index * 4;
      if (angles && target) {
        let error = 0, excess = 0;
        for (let i = start; i < start + 4; i++) {
          const delta = Math.abs(target[i] - angles[i]);
          error = Math.max(error, delta);
          if (matched) excess = Math.max(excess, delta - Math.abs(empty.target[i] - empty.angles[i]));
        }
        point.error_rad[finger] = error;
        if (matched) point.excess_rad[finger] = excess;
      }
      if (effort) {
        let peak = 0;
        for (let i = start; i < start + 4; i++) peak = Math.max(peak, Math.abs(effort[i]));
        point.effort[finger] = peak;
      }
      if (tips && index) {
        const i = 3 * index;
        const gap = Math.hypot(tips[i] - tips[0], tips[i + 1] - tips[1], tips[i + 2] - tips[2]);
        point.gaps_m[finger] = gap;
        if (matched) point.extra_gap_m[finger] = gap - empty.gaps_m[finger];
      }
    }

    if (
      !angles ||
      !tips ||
      !previous ||
      point.calibrated !== history.at(-1)?.calibrated ||
      commands.length !== previous.length ||
      commands.some((v, i) => Math.abs(v - previous[i]) > 0.001) ||
      time - history.at(-1)?.time > window_s
    ) {
      since = time;
      previous = angles && tips ? commands : null;
      contacts = [];
    }
    history.push(point);
    while (history[0].time < time - window_s || history.length > 512) history.shift();
    let first = 0;
    while (first < history.length && history[first].time < since + 0.15) first++;
    const count = history.length - first;
    reference = null;
    const drop = {};
    if (!angles || !tips) warnings.push('feedback_missing');
    else if (count >= 3) {
      const last = history.slice(-3);
      if (
        target &&
        selected.every((f) =>
          f === 'thumb' || last.every((p) => Math.abs(p.gaps_m[f] - point.gaps_m[f]) < drop_m),
        )
      ) reference = { target, angles, gaps_m: point.gaps_m, fingers: selected };
      const metric = matched ? 'excess_rad' : 'error_rad';
      const next = empty && !matched ? [] : selected.filter(
        (f) =>
          last.every((p) => p[metric][f] >= error_rad) ||
          (contacts.includes(f) && last.some((p) => p[metric][f] > error_rad * 0.65)),
      );
      const lost = contacts.some((f) => !next.includes(f));
      let closing = false;
      for (const [f, gap] of Object.entries(point.gaps_m)) {
        drop[f] = history[first].gaps_m[f] - gap;
        if (drop[f] < drop_m) continue;
        let falling = 0;
        for (let i = first + 1; i < history.length; i++)
          if (history[i].gaps_m[f] < history[i - 1].gaps_m[f]) falling++;
        if (falling >= (count - 1) * 0.6 || last[0].gaps_m[f] - gap >= drop_m) closing = true;
      }
      if (closing && (contacts.length || next.length)) warnings.push('possible_slip');
      if (lost) warnings.push('contact_lost');
      if (closing) warnings.push('closing_trend');
      if (next.some((f) => !contacts.includes(f))) warnings.push('contact_candidate');
      contacts = next;
    }
    const alert = warnings.find((event) => !prior?.includes(event));
    prior = warnings;
    return {
      value: {
        ...point, drop_m: drop, contact_candidates: contacts, warnings, baseline_ready: !!reference,
        opposition: contacts.includes('thumb') ? contacts.filter((f) => f !== 'thumb') : [],
      },
      alert,
    };
  }
  return {
    history,
    sample,
    get reference() {
      return reference;
    },
  };
}

export function monitor(live, binding, debug, signal, options = {}, evidence = evidenceStore([], {}), target) {
  const sensors = new Map(),
    alerts = [];
  const disabledHands = new Set(),
    wakes = new Set();
  let lastFeedback,
    gripChange,
    revision = 0,
    motion;
  const clock = sessionClock(live, binding);
  const recording = options.recording
    ? motionRecording(live, binding, options, target, clock, evidence, signal, sample)
    : undefined;
  function notify(event, firstAction = 0) {
    if (signal.aborted) return;
    event.time ??= clock.now();
    const { events } = evidence.records;
    event.id = 'E' + evidence.turn + '.' + (events.length + 1);
    const action = evidence.records.actions.findLast((a, i) => i >= firstAction && a.start <= event.time);
    if (action) {
      event.action = action.id;
      event.elapsed = seconds(event.time - action.start);
    }
    const { id, time, elapsed, key, alert, motion, side } = event;
    const record = { id, time, elapsed, action: action?.id, key, alert, motion, side };
    if (event.steps != null) Object.assign(record, { steps: event.steps, reason: event.reason });
    events.push(record);
    if (
      alert?.includes('possible_slip') ||
      (recording?.cameras.length &&
        (alert === 'closing_trend' ||
          alert === 'contact_lost' ||
          (alert === 'closed' && event.phase === 'narrowing' && event.drop_m > 0)))
    )
      gripChange = record;
    debug?.record('rua.event', { event });
    alerts.push(event);
    if (alerts.length > 32) alerts.shift();
    for (const wake of wakes) wake();
  }
  let lastPosture;
  function observePosture({ posture, time }) {
    if (!posture) return;
    const { near_limit_deg, arm_ratio } = posture;
    if (lastPosture) {
      const limits = Object.entries(near_limit_deg).filter(([name, margin]) => {
        const old = lastPosture.near_limit_deg[name];
        return old == null || (old >= 0 && margin < 0);
      });
      const ratios = Object.entries(arm_ratio).filter(([side, ratio]) =>
        ratio < 0.03 && lastPosture.arm_ratio[side] >= 0.03);
      if (limits.length || ratios.length)
        notify({
          key: 'posture', alert: 'posture_change', time,
          near_limit_deg: Object.fromEntries(limits), arm_ratio: Object.fromEntries(ratios),
        });
    }
    lastPosture = posture;
  }
  function sample({ key, revision, value }) {
    if (key === 'record') {
      for (const side of ['left', 'right']) {
        const key = 'hand.' + side;
        const sensor = sensors.get(key);
        if (sensor && recording?.tools[side] === 'wuji_hand2') {
          const point = value[side] ?? { error: value.error };
          sample({ key, revision: sensor.revision, value: { ...point, time: value.time } });
        }
      }
      return recording?.record(value);
    }
    const sensor = sensors.get(key);
    if (!sensor || sensor.revision !== revision || signal.aborted) return;
    value.time = Number.isFinite(value.time) ? clock.at(value.time) : clock.now();
    const action = evidence.records.actions.findLast((a) => a.start <= value.time);
    if (action && !(sensor.automatic && key.startsWith('hand.')))
      action.samples.push({
        key,
        elapsed: seconds(value.time - action.start),
        value,
      });
    const old = sensor.latest;
    let alert;
    if (value.error) {
      if (key.startsWith('hand.')) sensor.curve.sample({ time: value.time });
      if (old?.error !== value.error) alert = 'unavailable';
    } else if (sensor.curve) {
      const point = sensor.curve.sample(value);
      if (!point) return;
      ({ value, alert } = point);
    } else if ('lost' in value && value.lost !== (old?.lost ?? false))
      alert = value.lost ? 'lost' : 'reacquired';
    sensor.latest = value;
    sensor.at = value.time;
    if (alert) notify({ key, alert, ...value });
    else for (const wake of wakes) wake(true);
  }
  function reading(sensor, time, history = false) {
    return {
      ...sensor.latest,
      age_ms: sensor.at == null ? null : Math.round((time - sensor.at) * 1000),
      history: history ? sensor.curve?.history : undefined,
    };
  }
  function snapshot(history = false) {
    const rows = {};
    const time = clock.now();
    for (const [key, s] of sensors) rows[key] = reading(s, time, history);
    return {
      time,
      anchor: clock.anchor,
      motion: motion?.status ?? 'idle',
      sensors: rows,
      events: alerts.map((event) => ({ ...event, ago: seconds(time - event.time) })),
    };
  }
  function configure(spec, target) {
    const { kind, side, cam } = spec;
    if (kind === 'track' && !cameraEnabled(options, cam)) throw Error('Camera disabled');
    if (['hand', 'grip'].includes(kind) && options.gripDetection === false)
      throw Error('Grip detection disabled');
    if (!['grip', 'hand', 'track', 'joints'].includes(kind)) throw Error('Invalid sensor type');
    const key = kind === 'joints' ? kind : kind + '.' + (kind === 'track' ? cam : side);
    if (spec.enabled) {
      if (kind === 'joints') {
        if (!Array.isArray(spec.names) || !spec.names.length) throw Error('Expected joint names');
      } else if (kind === 'grip' || kind === 'hand') {
        if (!['left', 'right'].includes(side)) throw Error('Invalid sensor');
        const valid = kind === 'grip' ? spec.closed_m >= 0 : spec.error_rad > 0;
        if (!(spec.drop_m > 0 && valid && spec.window_s > 0 && spec.window_s <= 20))
          throw Error('Invalid grip thresholds or window (0–20 s)');
      } else if (
        !['head', 'left', 'right'].includes(cam) ||
        !Array.isArray(spec.box) ||
        spec.box.length !== 4 ||
        !spec.box.every(Number.isFinite) ||
        !(spec.threshold > 0 && spec.threshold <= 1)
      )
        throw Error('Expected a camera pixel box xywh and threshold in (0,1]');
      let empty;
      if (kind === 'hand' && spec.empty) {
        const sensor = sensors.get(key);
        empty = sensor?.curve.reference;
        if (
          !empty ||
          sensor.latest.error ||
          clock.now() - sensor.at > spec.window_s ||
          !spec.fingers.every((f) => empty.fingers.includes(f))
        )
          throw Error('Watch the same fingers through a settled empty close before calibration');
      }
      sensors.set(key, {
        revision: ++revision,
        automatic: target != null,
        curve: kind === 'grip' ? gripCurve(spec, target) : kind === 'hand' ? handCurve(spec, empty) : null,
      });
    } else sensors.delete(key);
    if (kind === 'hand') {
      if (spec.enabled) disabledHands.delete(side);
      else disabledHands.add(side);
      if (recording?.tools[side] === 'wuji_hand2') return { key, enabled: spec.enabled };
    }
    live.ruaSensor(key, spec.enabled ? spec : null, revision, sample);
    return { key, enabled: spec.enabled };
  }
  async function execute(payload, input = JSON.parse(payload)) {
    if (input.op === 'camera' || input.op === 'tags') {
      if (!cameraEnabled(options, input.cam)) throw Error('Camera disabled');
      if (options.cameras?.[input.cam]?.depth === false) {
        input.depth = false;
        payload = JSON.stringify(input);
      }
    }
    if (input.op === 'raw_views' && options.cameras) {
      input.selection = JSON.stringify(
        Object.fromEntries(
          ['head', 'left', 'right']
            .filter((cam) => cameraEnabled(options, cam))
            .map((cam) => [cam, input.depth && options.cameras?.[cam]?.depth !== false]),
        ),
      );
      payload = JSON.stringify(input);
    }
    const action =
      !input.dry_run && ['goto', 'arc', 'gripper', 'hands', 'write', 'keyframes', 'lift'].includes(input.op)
        ? evidence.begin(input, clock.now())
        : undefined;
    const { op, side, grip, opening, dry_run } = input;
    if (action && options.gripDetection !== false && ['hands', 'goto', 'arc'].includes(op)) {
      for (const name of ['left', 'right']) {
        if (target?.tools?.[name] !== 'wuji_hand2' || disabledHands.has(name) || sensors.has('hand.' + name))
          continue;
        const used = op === 'hands'
          ? input[name] != null || input.frames?.some((frame) => frame?.[name] != null)
          : input.hands?.[name] != null || (name === side && input.hand != null);
        if (used)
          configure(
            { kind: 'hand', side: name, enabled: true, fingers: digits, window_s: 0.8, drop_m: 0.003, error_rad: 0.12 },
            true,
          );
      }
    }
    const goal = op === 'gripper' ? opening : grip;
    const key = 'grip.' + side;
    const commanded = action && goal != null ? sensors.get(key)?.curve : undefined;
    let reply, result, ended;
    try {
      reply = await live.rua(payload, binding, (started) => {
        if (action) action.start = clock.at(started);
        commanded?.command(goal, true);
      });
      ended = reply?.ended;
      clock.frames(reply);
    } catch (error) {
      if (action) {
        action.error = error.message;
        action.rejected = error.submitted === false;
        if (motion?.interrupted) action.interrupted = true;
      }
      ended = error.ended;
      throw error;
    } finally {
      if (action) {
        if (action.start != null) commanded?.command(goal, false);
        action.start ??= action.requested;
        action.end = ended == null ? clock.now() : clock.at(ended);
      }
    }
    if (reply?.json && (action || input.op === 'state')) {
      result = JSON.parse(reply.json);
      if (result && Object.hasOwn(result, 'time'))
        result.time = clock.real ? clock.at(reply.ended ?? wallTime()) : clock.at(result.time);
      if (action) action.result = result;
      else {
        if (options.cameras) {
          for (const [name, info] of Object.entries(result.cameras)) {
            if (!cameraEnabled(options, name)) delete result.cameras[name];
            else if (options.cameras[name]?.depth === false) info.depth = false;
          }
          if (!Object.keys(result.cameras).length)
            result.capabilities = result.capabilities.filter((key) => key !== 'camera');
        }
        if (result.hands) {
          const time = clock.now();
          for (const [side, hand] of Object.entries(result.hands)) {
            const sensor = sensors.get('hand.' + side);
            hand.watch = sensor ? reading(sensor, time) : null;
          }
        }
        observePosture(result);
        evidence.current?.states.push(result);
        lastFeedback = { time: result.time, arms: result.arms };
      }
      reply.json = JSON.stringify(result);
    }
    if (signal.aborted || !reply?.json) return reply;
    if (dry_run || !['goto', 'arc', 'gripper'].includes(op)) return reply;
    if (result.submitted === false) return reply;
    const sensor = sensors.get(key);
    const { width_m, effort, delta_width_m, error_m } = result;
    const warnings = [];
    if (error_m > 0.012) warnings.push('position_error');
    if (options.gripDetection !== false && goal != null) {
      if (!sensor || sensor.automatic) {
        const closing = goal === 'close' || (Number.isFinite(goal) && goal < width_m);
        const enabled = closing && width_m > 0.002;
        if (enabled || sensor)
          configure({ kind: 'grip', side, enabled, window_s: 1, drop_m: 0.002, closed_m: 0.002 }, goal);
      }
    } else if (options.gripDetection !== false && width_m != null) {
      if (sensor ? sensor.curve.motionDrop(width_m, delta_width_m) : delta_width_m <= -0.002)
        warnings.push('possible_slip');
    }
    if (warnings.length) {
      result.warning = warnings.join(' ');
      notify({ time: action.end, op, side, alert: result.warning, error_m, width_m, delta_width_m, effort });
      return { ...reply, json: JSON.stringify(result) };
    }
    return reply;
  }
  function launch(payload) {
    if (motion) throw Error('Join the previous action first');
    const input = JSON.parse(payload);
    const loop = input.op === 'control';
    const time = clock.now();
    motion = {
      status: 'running',
      time,
      loop,
      first: evidence.records.actions.length,
      ...Promise.withResolvers(),
    };
    live.ruaBackground(true);
    if (!loop) {
      // Dispatch now so the SDK receipt carries the action ID. Python owns the job.
      motion.device = execute(payload, input).catch((error) => ({ error }));
    }
    return { motion: 'running', action: loop ? null : evidence.current?.id, time };
  }
  function untilEvent(timeout, samples = false) {
    if ((!samples && alerts.length) || signal.aborted) return;
    return new Promise((resolve) => {
      const snapshots = !clock.real && live.cameraNodes?.events;
      const deadline = clock.now() + Math.min(60, timeout);
      const timer = timeout && !snapshots && setTimeout(done, Math.min(60, timeout) * 1000);
      function check() {
        if (clock.now() >= deadline) done();
      }
      if (timeout && snapshots) snapshots.addEventListener('snapshot', check);
      function done() {
        clearTimeout(timer);
        if (timeout && snapshots) snapshots.removeEventListener('snapshot', check);
        wakes.delete(wake);
        signal.removeEventListener('abort', done);
        resolve();
      }
      signal.addEventListener('abort', done, { once: true });
      const wake = (sample) => {
        if (!sample || samples) done();
      };
      wakes.add(wake);
    });
  }
  async function request(input) {
    if (input.op === 'watch') return configure(input);
    if (input.op === 'monitor') {
      if (input.next && motion?.status === 'running') await untilEvent(0, true);
      else if (input.timeout > 0 && (!motion || motion.status === 'running')) await untilEvent(input.timeout);
      const result = snapshot(input.history);
      if (!input.peek) alerts.length = 0;
      return result;
    }
    if (!motion) throw Error('No pending action');
    if (input.op === 'wait') {
      const reply = await motion.device;
      if (reply.error) throw reply.error;
      return JSON.parse(reply.json);
    }
    if (input.op === 'interrupt') {
      motion.interrupted = true;
      if (live.execution.owner === 'rua') live.interruptRua();
      return null;
    }
    if (input.op === 'finish') {
      const { motion: status, error, steps, reason } = input;
      const event = {
        time: motion.loop ? clock.now() : evidence.current?.end,
        motion: status,
        error,
        result: motion.loop ? { steps, reason } : evidence.current?.result,
      };
      if (motion.loop)
        Object.assign(event, {
          steps,
          reason,
          start: motion.time,
          actions: evidence.records.actions.length - motion.first,
        });
      live.ruaBackground(false);
      motion.status = status;
      motion.event = event;
      notify(event, motion.first);
      motion.resolve(event);
      return { motion: status, error, event: event.id, time: event.time, action: event.action };
    }
    if (input.op !== 'collect') throw Error('Unknown monitor request');
    const index = alerts.indexOf(motion.event);
    if (index >= 0) alerts.splice(index, 1);
    motion = undefined;
    return null;
  }
  function receive() {
    if (!alerts.length) return;
    const last = alerts.at(-1);
    const events = [];
    const time = clock.now();
    let previous;
    for (const { result, effort, angles, target, tips, ...event } of alerts) {
      const { key, side, action, alert, motion, error } = event;
      const identity = [key, side, action, alert, motion, error].join('|');
      if (identity === previous) {
        const last = events.pop();
        event.count = (last.count ?? 1) + 1;
        event.since = last.since ?? last.time;
      }
      previous = identity;
      event.ago = seconds(time - event.time);
      events.push(event);
    }
    return {
      data: { time, anchor: clock.anchor, motion: motion?.status ?? 'idle', action: evidence.current?.id, events },
      acknowledge() {
        const i = alerts.indexOf(last);
        if (i >= 0) alerts.splice(0, i + 1);
      },
    };
  }
  signal.addEventListener(
    'abort',
    () => {
      for (const key of sensors.keys()) live.ruaSensor(key, null, revision);
      sensors.clear();
    },
    { once: true },
  );
  return {
    execute,
    recording,
    clock,
    snapshot,
    get gripChange() {
      return gripChange;
    },
    get lastFeedback() {
      return lastFeedback;
    },
    compactDelay() {
      if (motion?.status === 'running') return 'motion';
      if (alerts.length) return 'events';
    },
    async settleForCompaction() {
      if (motion?.status !== 'running') return;
      signal.throwIfAborted();
      const abort = Promise.withResolvers();
      const stop = () => abort.reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
      try {
        await Promise.race([motion.promise, abort.promise]);
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
    launch,
    request,
    receive,
    get outcome() {
      return motion?.promise;
    },
    get pending() {
      return !!motion;
    },
    get running() {
      return motion?.status === 'running';
    },
    settle: () => (motion?.status === 'running' ? untilEvent() : undefined),
  };
}
