import { cameraEnabled } from '../../workspace/rua-capabilities.js';
import { motionRecording } from './recording.js';

export function gripCurve({ window_s, drop_m, closed_m }) {
  const history = [];
  let prior;
  function sample({ time, width_m, effort }) {
    if (!Number.isFinite(time) || time <= history.at(-1)?.time) return;
    history.push({ time, width_m, effort });
    while (history[0].time < time - window_s || history.length > 512) history.shift();
    const valid = history.slice(history.findLastIndex((p) => p.width_m == null) + 1);
    const drop = valid.length ? valid[0].width_m - width_m : null;
    let event;
    if (width_m == null) event = 'feedback_missing';
    else if (width_m <= closed_m) event = 'closed';
    else if (drop >= drop_m && valid.length >= 3) {
      const falling = valid.filter((p, i) => i && p.width_m < valid[i - 1].width_m).length;
      if (falling >= (valid.length - 1) * 0.6 || valid.at(-3).width_m - width_m >= drop_m)
        event = 'closing_trend';
    }
    const changed = prior !== event;
    prior = event;
    return {
      value: { time, width_m, effort, drop_m: drop, warning: event ?? null },
      alert: changed && event,
    };
  }
  return { history, sample };
}

const digits = ['thumb', 'index', 'middle', 'ring', 'little'];

export function handCurve({ fingers, window_s, drop_m, error_rad }, empty) {
  if (!Array.isArray(fingers) || !fingers.length || !fingers.every((f) => digits.includes(f)))
    throw Error('Expected a selection of thumb, index, middle, ring, little');
  const selected = [...new Set(fingers)];
  const peak = (values) => Math.max(...values.map(Math.abs));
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
    for (const finger of selected) {
      const index = digits.indexOf(finger);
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
      if (effort) point.effort[finger] = peak(effort.slice(start, start + 4));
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
    const held = history.filter((p) => p.time >= since + 0.15);
    reference = null;
    const drop = {};
    if (!angles || !tips) warnings.push('feedback_missing');
    else if (held.length >= 3) {
      const last = held.slice(-3);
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
        drop[f] = held[0].gaps_m[f] - gap;
        if (drop[f] < drop_m) continue;
        const falling = held.filter((p, i) => i && p.gaps_m[f] < held[i - 1].gaps_m[f]).length;
        if (falling >= (held.length - 1) * 0.6 || held.at(-3).gaps_m[f] - gap >= drop_m) closing = true;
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
      value: { ...point, drop_m: drop, contact_candidates: contacts, warnings, baseline_ready: !!reference },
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

export function monitor(live, binding, debug, signal, options = {}, evidence) {
  const sensors = new Map(),
    alerts = [];
  let lastFeedback,
    movingAt = -Infinity,
    revision = 0,
    motion,
    wake;
  const recording = motionRecording((spec, id) => live.ruaSensor('record', spec, id, sample), signal);
  function notify(event) {
    if (signal.aborted) return;
    if (evidence?.current) event.action = evidence.current.id;
    debug?.record('rua.event', { event });
    alerts.push(event);
    if (alerts.length > 32) alerts.shift();
    wake?.();
  }
  // A stationary grasp can last minutes. Look at recent motion, not the presence of contact.
  function observeSpeed(joints) {
    if (joints && Object.values(joints).some((row) => Math.abs(row?.[1] ?? 0) > 0.05))
      movingAt = performance.now();
  }
  function instability() {
    const now = performance.now();
    if (now - movingAt < 350) return 'joints';
    for (const sensor of sensors.values()) {
      if (!sensor.curve) continue;
      const last = sensor.latest;
      if (
        !last ||
        last.error ||
        now - sensor.at > 1000 ||
        last.warning === 'feedback_missing' ||
        last.warnings?.includes('feedback_missing')
      )
        return 'feedback';
      if (
        last.warning === 'closing_trend' ||
        last.warnings?.includes('closing_trend') ||
        last.warnings?.includes('possible_slip')
      )
        return 'grip';
      const rows = sensor.curve.history.filter((row) => last.time - row.time <= 0.3);
      if (rows.length < 3) return 'feedback';
      const gaps = last.gaps_m ?? { width_m: last.width_m };
      for (const [key, gap] of Object.entries(gaps)) {
        if (
          gap == null ||
          rows.some((row) => {
            const prior = (row.gaps_m ?? row)[key];
            return prior == null || Math.abs(gap - prior) >= sensor.tolerance;
          })
        )
          return 'grip';
      }
    }
  }
  function sample({ key, revision, value }) {
    if (key === 'record') return recording.sample(revision, value);
    const sensor = sensors.get(key);
    if (!sensor || sensor.revision !== revision || signal.aborted) return;
    const action = evidence?.current;
    if (action)
      action.samples.push({
        key,
        elapsed: (Math.round(performance.timeOrigin + performance.now()) - action.start) / 1000,
        value,
      });
    if (key === 'joints') observeSpeed(value.joints);
    const old = sensor.latest;
    let alert;
    if (value.error) {
      if (old?.error !== value.error) alert = 'unavailable';
    } else if (sensor.curve) {
      const point = sensor.curve.sample(value);
      if (!point) return;
      ({ value, alert } = point);
    } else if ('lost' in value && value.lost !== (old?.lost ?? false))
      alert = value.lost ? 'lost' : 'reacquired';
    sensor.latest = value;
    sensor.at = performance.now();
    if (alert) notify({ key, alert, ...value });
    else wake?.(true);
  }
  function snapshot(history = false) {
    const rows = {};
    for (const [key, s] of sensors)
      rows[key] = {
        ...s.latest,
        age_ms: s.at == null ? null : Math.round(performance.now() - s.at),
        history: history ? s.curve?.history : undefined,
      };
    return { motion: motion?.status ?? 'idle', sensors: rows, events: alerts.slice() };
  }
  function configure(spec, grasp) {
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
        throw Error('Expected a raw pixel box xywh and threshold in (0,1]');
      let empty;
      if (kind === 'hand' && spec.empty) {
        const sensor = sensors.get(key);
        empty = sensor?.curve.reference;
        if (
          !empty ||
          sensor.latest.error ||
          performance.now() - sensor.at > spec.window_s * 1000 ||
          !spec.fingers.every((f) => empty.fingers.includes(f))
        )
          throw Error('Watch the same fingers through a settled empty close before calibration');
      }
      sensors.set(key, {
        revision: ++revision,
        grasp,
        tolerance: spec.drop_m / 2,
        curve: kind === 'grip' ? gripCurve(spec) : kind === 'hand' ? handCurve(spec, empty) : null,
      });
    } else sensors.delete(key);
    live.ruaSensor(key, spec.enabled ? spec : null, revision, sample);
    return { key, enabled: spec.enabled };
  }
  async function execute(payload) {
    const input = JSON.parse(payload);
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
        ? evidence?.begin(input)
        : undefined;
    const marker = recording.mark(input, action?.id);
    let reply;
    try {
      reply = await live.rua(payload, binding);
      if (action && reply.json) action.result = JSON.parse(reply.json);
    } catch (error) {
      if (action) action.error = error.message;
      throw error;
    } finally {
      if (action) action.end = Math.round(performance.timeOrigin + performance.now());
      if (marker) marker.end = performance.timeOrigin + performance.now();
    }
    if (input.op === 'state') {
      if (input.observation) recording.observe();
      if (reply.json && (options.cameras || evidence)) {
        const state = JSON.parse(reply.json);
        if (options.cameras) {
          for (const [name, info] of Object.entries(state.cameras)) {
            if (!cameraEnabled(options, name)) delete state.cameras[name];
            else if (options.cameras?.[name]?.depth === false) info.depth = false;
          }
          if (!Object.keys(state.cameras).length)
            state.capabilities = state.capabilities.filter((key) => key !== 'camera');
          reply = { json: JSON.stringify(state) };
        }
        observeSpeed(state.joints);
        evidence?.current?.states.push(state);
        lastFeedback = { time: state.time, arms: state.arms };
      }
    }
    if (signal.aborted || !reply.json) return reply;
    const { op, side, grip, opening, dry_run } = input;
    if (dry_run || !['goto', 'arc', 'gripper'].includes(op)) return reply;
    const result = JSON.parse(reply.json);
    if (result.submitted === false) return reply;
    const key = 'grip.' + side;
    const sensor = sensors.get(key);
    const goal = op === 'gripper' ? opening : grip;
    const { width_m, effort, delta_width_m, error_m } = result;
    const warnings = [];
    if (error_m > 0.012) warnings.push('position_error');
    if (options.gripDetection !== false && goal != null) {
      if (!sensor || sensor.grasp != null) {
        const closing = goal === 'close' || (Number.isFinite(goal) && goal < width_m);
        const enabled = closing && width_m > 0.002;
        if (enabled || sensor)
          configure({ kind: 'grip', side, enabled, window_s: 1, drop_m: 0.002, closed_m: 0.002 }, width_m);
      }
    } else if (options.gripDetection !== false && width_m != null) {
      const drop = Math.max(-(delta_width_m ?? 0), (sensor?.grasp ?? width_m) - width_m);
      if (drop >= 0.002) {
        warnings.push('possible_slip');
        if (sensor?.grasp != null) sensor.grasp = width_m;
      }
    }
    if (warnings.length) {
      result.warning = warnings.join(' ');
      if (action) action.result = result;
      notify({ op, side, alert: result.warning, error_m, width_m, delta_width_m, effort });
      return { ...reply, json: JSON.stringify(result) };
    }
    return reply;
  }
  function launch(payload) {
    if (motion) throw Error('Join the previous action first');
    const action = (motion = { status: 'running' });
    action.done = execute(payload)
      .then((reply) => {
        const result = JSON.parse(reply.json);
        action.status = result?.submitted === false ? 'rejected' : 'completed';
        action.result = result;
      })
      .catch((error) => {
        action.status = action.interrupted
          ? 'interrupted'
          : error.submitted === false
            ? 'rejected'
            : 'unknown';
        action.error = error.message;
      })
      .then(() => {
        action.event = { motion: action.status, error: action.error, result: action.result };
        notify(action.event);
        return action.event;
      });
    return { motion: 'running' };
  }
  function untilEvent(timeout, samples = false) {
    if (alerts.length || signal.aborted) return;
    return new Promise((resolve) => {
      const timer = timeout && setTimeout(done, Math.min(60, timeout) * 1000);
      function done() {
        clearTimeout(timer);
        wake = undefined;
        signal.removeEventListener('abort', done);
        resolve();
      }
      signal.addEventListener('abort', done, { once: true });
      wake = (sample) => {
        if (!sample || samples) done();
      };
    });
  }
  async function request(input) {
    if (input.op === 'watch') return configure(input);
    if (input.op === 'monitor') {
      if (input.next && motion?.status === 'running') await untilEvent(0, true);
      else if (input.timeout > 0 && (!motion || motion.status === 'running')) await untilEvent(input.timeout);
      const result = snapshot(input.history);
      alerts.length = 0;
      return result;
    }
    if (!motion || !['join', 'interrupt'].includes(input.op)) throw Error('No pending action');
    if (input.op === 'interrupt' && motion.status === 'running' && live.execution.owner === 'rua') {
      motion.interrupted = true;
      live.interruptRua();
    }
    await motion.done;
    const { status, error, result, event } = motion;
    const index = alerts.indexOf(event);
    if (index >= 0) alerts.splice(index, 1);
    motion = undefined;
    return { motion: status, error, result };
  }
  function receive() {
    if (!alerts.length) return;
    const last = alerts.at(-1);
    const events = [];
    let previous;
    for (const { result, effort, angles, target, tips, ...event } of alerts) {
      const { key, side, action, alert, motion, error } = event;
      const identity = [key, side, action, alert, motion, error].join('|');
      // Only collapse adjacent repeats. Losing and reacquiring contact are ordered transitions.
      if (identity === previous) {
        const last = events.pop();
        event.count = (last.count ?? 1) + 1;
        event.since = last.since ?? last.time;
      }
      previous = identity;
      events.push(event);
    }
    return {
      data: { motion: motion?.status ?? 'idle', action: evidence?.current?.id, events },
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
    snapshot,
    get lastFeedback() {
      return lastFeedback;
    },
    compactDelay() {
      if (motion?.status === 'running') return 'motion';
      if (alerts.length) return 'events';
      return instability();
    },
    async settleForCompaction() {
      signal.throwIfAborted();
      const abort = Promise.withResolvers();
      const stop = () => abort.reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
      try {
        if (motion?.status === 'running') await Promise.race([motion.done, abort.promise]);
        // At the hard limit no new inference fits. Allow a short settling interval
        // for feedback but never wait indefinitely for a missing sensor.
        const deadline = performance.now() + 1000;
        while (instability() && performance.now() < deadline)
          await Promise.race([new Promise((resolve) => setTimeout(resolve, 50)), abort.promise]);
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
    launch,
    request,
    receive,
    get outcome() {
      return motion?.done;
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
