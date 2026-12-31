import { recordingSelected } from '../../workspace/rua-capabilities.js';
import { cameraSide } from '../../workspace/cameras.js';
import { recordingSize } from '../../simulation/wrist-camera-mounts.js';
import { seconds } from './clock.js';
import { recordVideo, decode, recordingSeconds } from './video.js';

function actionInfo({ id, start, end, input }) {
  return { id, op: input.op, side: input.side, start, end };
}

export function reviewWindow(input, records, now, anchor) {
  const { action, event, interval, count, start, end } = input;
  if (action != null && event != null) throw Error('Select one action or event');
  const origin = input.origin ?? (event != null ? 'event' : action != null ? 'start' : 'result');
  function find(rows, id) {
    return Number.isInteger(id) ? rows.at(id) : rows.find((r) => r.id === id);
  }
  const step = find(records.actions, action ?? -1);
  const point = find(records.events, event ?? -1);
  const base = {
    result: anchor ?? now,
    now,
    absolute: 0,
    start: step?.start,
    end: step?.end,
    event: point?.time,
  }[origin];
  if (
    !Number.isFinite(base) ||
    (action != null && !['start', 'end'].includes(origin)) ||
    (event != null && origin !== 'event')
  )
    throw Error('Unavailable review anchor. Check robot.recording()');
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 12 ||
    (interval != null && (!Number.isFinite(interval) || interval < 1 / 15))
  )
    throw Error('Expected 1–12 frames and interval >= 1/15 seconds');
  const duration = origin === 'start' ? (step.end ?? now) - base : 0;
  const overview = input.show !== false && input.cam?.length !== 0 && start == null && end == null;
  const margin = overview && origin === 'start' ? 0.5 : 0;
  const a = start ?? (origin === 'start' ? -margin : origin === 'absolute' ? now - 2 : -2);
  const b = end ?? (origin === 'absolute' ? now : overview && origin === 'event' ? 1 : duration + margin);
  if (![a, b].every(Number.isFinite) || a > b) throw Error('Expected ordered offsets in seconds');
  const left = Math.max(0, seconds(now - recordingSeconds));
  const from = Math.max(left, seconds(base + a)),
    to = Math.min(now, seconds(base + b));
  if (from > to || (overview && ['start', 'event'].includes(origin) && base + duration < left))
    throw Error('Outside retained window t=' + left + '…' + now);
  return {
    now,
    origin,
    anchor: base,
    from,
    to,
    action: ['start', 'end'].includes(origin) ? step.id : origin === 'event' ? point.action : undefined,
    event: origin === 'event' ? point.id : undefined,
    truncated: from > seconds(base + a) || to < seconds(base + b),
  };
}

function coverage(rows) {
  let gap = null;
  for (let i = 1; i < rows.length; i++) gap = Math.max(gap, rows[i].time - rows[i - 1].time);
  return {
    frames: rows.length,
    first: rows[0]?.time ?? null,
    last: rows.at(-1)?.time ?? null,
    max_gap_s: gap == null ? null : seconds(gap),
  };
}

// Use local footage on both sides of a short request, never a different part of the recording.
function widen(window, sources, count, interval) {
  const { from, to, now } = window;
  const nearby = sources
    .map(({ frames }) =>
      frames.map(({ time }) => Math.max(0, from - time, time - to)).filter((distance) => distance <= 1),
    )
    .filter((distances) => distances.some((d) => d <= 1 / 15));
  if (!nearby.length) return;
  const distances = nearby.flat().sort((a, b) => a - b);
  const span = (Math.floor(count / nearby.length) - 1) * (interval ?? 0);
  const needed = distances[Math.min(count, distances.length) - 1];
  const pad = Math.min(1, Math.max((span - (to - from)) / 2, needed));
  if (pad <= 0) return;
  const extra = Math.ceil(pad * 1000) / 1000;
  window.from = Math.max(0, seconds(now - recordingSeconds), seconds(from - extra));
  window.to = Math.min(now, seconds(to + extra));
}

export function reviewFrames(window, sources, { count, interval, show = true }, events = []) {
  if (show) widen(window, sources, count, interval);
  const { from, to, anchor, event } = window;
  const available = sources.map(({ frames }) => frames.filter((r) => r.time >= from && r.time <= to));
  const views = show ? available.filter((rows) => rows.length).length : sources.length;
  const slots = Math.floor(count / Math.max(1, views));
  const fixed = !show && interval != null;
  const step = fixed ? interval : (to - from) / Math.max(1, slots - 1);
  const targets = Array.from({ length: slots }, (_, i) => from + i * step);
  if (fixed) {
    if (from + slots * step <= to + 0.0005) window.truncated = true;
  } else if (slots === 1) {
    targets[0] = event && from <= anchor && anchor <= to ? anchor : to;
  } else if (show && slots > 2 && step > 0) {
    // Keep both endpoints. Prefer the requested event, otherwise include nearby alerts.
    for (const time of event ? [anchor] : events.filter((e) => e.alert).map((e) => e.time)) {
      if (time <= from || time >= to) continue;
      const slot = Math.max(1, Math.min(slots - 2, Math.round((time - from) / step)));
      targets[slot] = time;
    }
  }

  const selected = available.map((frames, index) => {
    const rows = [];
    let i = 0;
    for (const target of targets) {
      if (target > to + 0.0005 || i >= frames.length) break;
      while (
        i + 1 < frames.length &&
        Math.abs(frames[i + 1].time - target) < Math.abs(frames[i].time - target)
      )
        i++;
      const row = frames[i];
      const close = Math.abs(row.time - target) <= Math.max(1 / 15, step / 2) + 0.001;
      if (!show && slots > 1 && !close) continue;
      if (rows.at(-1)?.row !== row) rows.push({ target: !show || close ? target : row.time, row });
      if (!show) i++;
    }
    return { ...sources[index], rows, stats: { ...coverage(frames), selected: 0 } };
  });

  // A dropped frame or an uneven camera split can leave cells free. Fill the largest gaps first.
  if (show) fillGaps(selected, available, count);
  const times = show
    ? [...new Set(selected.flatMap(({ rows }) => rows.map((r) => r.target)))].sort((a, b) => a - b)
    : targets;
  for (const { rows } of selected) {
    rows.sort((a, b) => a.row.time - b.row.time);
    for (const r of rows) r.slot = times.indexOf(r.target);
  }
  return selected;
}

function fillGaps(selected, available, count) {
  let left = count - selected.reduce((n, view) => n + view.rows.length, 0);
  while (left-- > 0) {
    let best,
      distance = 0;
    for (const [index, frames] of available.entries()) {
      const { rows } = selected[index];
      for (const row of frames) {
        const gap = Math.min(...rows.map((r) => Math.abs(r.row.time - row.time)));
        if (gap > distance) {
          best = { rows, row };
          distance = gap;
        }
      }
    }
    if (!best) break;
    best.rows.push({ target: best.row.time, row: best.row });
  }
}

const liveStreams = new WeakMap();

export function isRecording(options, camera) {
  return liveStreams.get(options)?.get(camera)?.active ?? false;
}

export function motionRecording(live, binding, options, target, clock, evidence, signal, sample) {
  const nodes = live.cameraNodes;
  const cameras = nodes
    ? [
        ...nodes.onboard(binding.id, options).map(cameraSide),
        ...(options.external ?? []).map((id) => 'external/' + id),
      ].filter((cam) => recordingSelected(options, cam, binding.backend))
    : [];
  const sides = ['left', 'right'].filter((side) => ['gripper', 'wuji_hand2'].includes(target?.tools?.[side]));
  const tools = Object.fromEntries(sides.map((side) => [side, target.tools[side]]));
  const streams = recordVideo(
    cameras,
    (cam) => nodes.recordingSource(binding.id, cam, options, clock),
    clock,
    signal,
    nodes,
  );
  liveStreams.set(options, streams);
  const curve = [];
  let error;
  if (sides.length) {
    live.ruaSensor('record', { kind: 'record', tools }, 1, sample);
    signal.addEventListener(
      'abort',
      () => {
        live.ruaSensor('record', null, 1);
        curve.length = 0;
      },
      { once: true },
    );
  }
  function prune(now) {
    const from = seconds(now - recordingSeconds);
    while (curve.length && (curve[0].time < from || curve.length > recordingSeconds * 30 + 1)) curve.shift();
  }
  function record(value) {
    if (signal.aborted) return;
    error = value.error;
    if (error) return;
    value.time = clock.at(value.time);
    curve.push(value);
    prune(value.time);
  }
  const records = evidence.records;
  function range(from, to, now, anchor) {
    return {
      actions: records.actions.filter((a) => (a.end ?? to) >= from && a.start <= to).map(actionInfo),
      events: records.events
        .filter((e) => e.time >= from && e.time <= to)
        .map((e) => ({ ...e, t: seconds(e.time - anchor), ago: seconds(now - e.time) })),
    };
  }
  function status() {
    const now = clock.now(),
      from = Math.max(0, seconds(now - recordingSeconds));
    prune(now);
    const cameras = {};
    for (const [cam, s] of streams) {
      const frames = s.ring.frames(from).filter((r) => r.time >= from);
      cameras[cam] = {
        codec: s.codec,
        ...coverage(frames),
        bytes: s.ring.bytes,
        dropped: s.dropped,
        error: s.error,
      };
    }
    return {
      active: !!(streams.size || sides.length) && !signal.aborted,
      now,
      anchor: clock.anchor,
      from,
      cameras,
      sides,
      tools,
      samples: curve.length,
      error,
      ...range(from, now, now, clock.anchor ?? now),
    };
  }
  async function request(input) {
    if (input.op === 'recording') return { json: JSON.stringify(status()) };
    if (input.op !== 'review') throw Error('Unknown recording operation');
    const { cam, side, count, width } = input;
    const views = cam == null || cam === 'all' ? cameras : Array.isArray(cam) ? cam : [cam];
    const window = reviewWindow(input, records, clock.now(), clock.anchor);
    if (views.length > count || new Set(views).size !== views.length || views.some((id) => !streams.has(id)))
      throw Error('Select distinct recorded cameras, at most one per frame slot. Check robot.recording()');
    if (side != null && !sides.includes(side)) throw Error('End effector not recorded');
    const limit = input.samples ?? recordingSeconds * 30 + 1;
    if (!Number.isInteger(limit) || limit < 1 || limit > recordingSeconds * 30 + 1)
      throw Error('Expected 1–1801 samples');
    if (!Number.isInteger(width) || width < 96 || width > 640) throw Error('Expected width 96–640');
    const sources = views.map((cam) => {
      const stream = streams.get(cam);
      return { cam, stream, frames: stream.ring.frames(window.now - recordingSeconds) };
    });
    const selection = views.length ? reviewFrames(window, sources, input, records.events) : [];
    const { anchor, from, to, now } = window;
    prune(now);
    const history = range(from, to, now, anchor);
    const selectedAction = history.actions.find((a) => a.id === window.action);
    const relative = (time) => {
      const during = (a) => a.start <= time && (a.end ?? now) >= time;
      const action =
        selectedAction && during(selectedAction) ? selectedAction : history.actions.findLast(during);
      return {
        time,
        t: seconds(time - anchor),
        ago: seconds(now - time),
        action: action?.id,
        elapsed: action && seconds(time - action.start),
      };
    };
    let segment = curve.filter((r) => r.time >= from && r.time <= to);
    if (segment.length > limit) {
      const last = segment.length - 1;
      segment = Array.from(
        { length: limit },
        (_, i) => segment[limit === 1 ? last : Math.round((i * last) / (limit - 1))],
      );
    }
    const samples = segment.map(({ time, ...row }) => {
      return { ...relative(time), ...(side ? { [side]: row[side] } : row) };
    });
    const stats = {};
    const geometry = {};
    let crop;
    const source = views.length === 1 && streams.get(views[0]).read?.geometry;
    if (source && Array.isArray(input.crop) && (input.raw || !source.fisheye)) {
      const [w, h] = source.resolution;
      const [x, y, dx, dy] = input.crop;
      if (
        w * 9 === h * 16 &&
        input.crop.length === 4 &&
        input.crop.every(Number.isFinite) &&
        x >= 0 &&
        y >= 0 &&
        dx > 0 &&
        dy > 0 &&
        x + dx <= w &&
        y + dy <= h
      )
        crop = [x / w, y / h, dx / w, dy / h];
    }
    const decodedWidth = input.transform && !crop ? recordingSize[0] : width;
    const frames = [],
      errors = {};
    if (error) errors.effectors = error;
    for (const { cam, stream, frames: all, rows, stats: available } of selection) {
      geometry[cam] = stream.read?.geometry;
      stats[cam] = available;
      if (!rows.length) {
        errors[cam] = stream.error || 'No retained frames in interval';
        continue;
      }
      try {
        const decoded = await decode(
          stream,
          all,
          rows.map(({ row }) => row),
          decodedWidth,
          signal,
          crop,
          input.raw ? null : geometry[cam]?.intrinsics,
        );
        Object.assign(stats[cam], {
          selected: rows.length,
          selected_first: rows[0].row.time,
          selected_last: rows.at(-1).row.time,
        });
        for (const {
          slot,
          row: { time, chunk },
        } of rows)
          frames.push({ cam, slot, ...relative(time), rgba: decoded.get(chunk.timestamp) });
      } catch (e) {
        signal.throwIfAborted();
        errors[cam] = e.message;
      }
    }
    if (!frames.length && !samples.length && !views.length) throw Error(error || 'No retained samples');
    frames.sort((a, b) => a.slot - b.slot);
    return {
      json: JSON.stringify({
        ...window,
        ...history,
        cameras: views,
        coverage: stats,
        decodedWidth,
        cropped: !!crop,
        geometry,
        tools,
        sides: side ? [side] : sides,
        errors,
        frames: frames.map(({ rgba, ...row }) => row),
        curve: samples,
      }),
      images: frames.map((r) => r.rgba),
    };
  }
  return { record, request, status, cameras, tools };
}
