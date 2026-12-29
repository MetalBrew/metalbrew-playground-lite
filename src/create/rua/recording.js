const now = () => performance.timeOrigin + performance.now();
const seconds = (ms) => Math.round(ms) / 1000;

export function motionRecording(subscribe, signal) {
  let clip,
    timer,
    firstFrame,
    revision = 0;

  function prune(at) {
    for (const rows of [clip.frames, clip.curve])
      while (rows.length && (rows[0].at < at - 10000 || rows.length > 300)) rows.shift();
  }

  function stop() {
    if (clip?.active) {
      clearTimeout(timer);
      clip.end = Math.min(now(), clip.start + 60000);
      clip.active = false;
      prune(clip.end);
      firstFrame?.();
      subscribe(null, ++revision);
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      stop();
      clip = undefined;
    },
    { once: true },
  );

  function sample(id, value) {
    if (!clip?.active || id !== revision) return;
    if (value.error) {
      clip.error = value.error;
      firstFrame?.();
      return;
    }
    if (value.at < clip.start || value.at > clip.start + 60000) return;
    if (value.jpeg) {
      clip.frames.push(value);
      firstFrame?.();
      clip.error = undefined;
    } else clip.curve.push(value);
    prune(now());
  }

  function mark({ op, dry_run, side }, id) {
    if (
      !clip?.active ||
      dry_run ||
      !['goto', 'arc', 'write', 'keyframes', 'gripper', 'hands', 'lift'].includes(op)
    )
      return;
    const action = { id, op, side, start: now() };
    clip.actions.push(action);
    if (clip.actions.length > 128) clip.actions.shift();
    return action;
  }

  function status() {
    if (!clip) return { active: false };
    const { cam, side, active, error, actions, frames, curve, start } = clip;
    const end = clip.end ?? now();
    prune(end);
    return {
      active,
      cam,
      side,
      error,
      elapsed_s: seconds(end - start),
      frames: frames.length,
      samples: curve.length,
      actions: actions.map((a) => ({
        id: a.id,
        op: a.op,
        side: a.side,
        start: seconds(a.start - start),
        end: a.end == null ? null : seconds(a.end - start),
      })),
    };
  }

  function review({ cam, side, origin, action, start, end, interval, count }) {
    if (!clip) throw Error('Start robot.record first');
    const { frames, curve, actions } = clip;
    if ((cam && cam !== clip.cam) || (side && side !== clip.side))
      throw Error('Camera or gripper differs from recording');
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      count > 12 ||
      !Number.isFinite(interval) ||
      interval < 1 / 30
    )
      throw Error('Use 1–12 frames and interval >= 1/30 seconds');
    if (!Number.isInteger(action) || ![start, end].every(Number.isFinite) || end < start)
      throw Error('Expected ordered offsets in seconds and an integer action index');
    const last = clip.end ?? now();
    prune(last);
    const anchor = {
      latest: last,
      observe: clip.observed,
      previous: clip.previous,
      start: actions.at(action)?.start,
      end: actions.at(action)?.end,
    }[origin];
    if (!Number.isFinite(anchor)) throw Error('Recording reference unavailable. Check robot.recording()');
    const from = anchor + start * 1000,
      to = Math.min(last, anchor + end * 1000);
    const selected = [];
    const step = interval * 1000;
    const candidates = frames.filter((r) => r.at >= from && r.at <= to);
    let limited = false,
      i = 0;
    for (
      let t = Math.max(from, last - 10000, clip.start);
      t <= to + 0.01 && i < candidates.length;
      t += step
    ) {
      while (i + 1 < candidates.length && Math.abs(candidates[i + 1].at - t) < Math.abs(candidates[i].at - t))
        i++;
      if (candidates[i].at - t >= step && t + step <= to) continue;
      if (selected.length === count) {
        limited = true;
        break;
      }
      selected.push(candidates[i++]);
    }
    const samples = curve.filter((r) => r.at >= from && r.at <= to);
    if (!selected.length && !samples.length) throw Error(clip.error || 'No retained samples in interval');
    const relative = ({ at, ...data }) => ({ t: seconds(at - anchor), ...data });
    return {
      json: JSON.stringify({
        cam: clip.cam,
        side: clip.side,
        error: clip.error,
        origin,
        action: ['start', 'end'].includes(origin) ? actions.at(action)?.id : undefined,
        truncated: limited || from < Math.max(last - 10000, clip.start) || anchor + end * 1000 > last,
        frames: selected.map(({ jpeg, ...row }) => relative(row)),
        curve: samples.map(relative),
      }),
      images: selected.map((r) => r.jpeg),
    };
  }

  function request(input, moving = false) {
    const { op, cam, side } = input;
    if (clip?.active && now() >= clip.start + 60000) stop();
    if (op === 'review') return review(input);
    if (op === 'record') {
      if (!['left', 'right'].includes(side) || !['left', 'right', 'head'].includes(cam))
        throw Error('Expected left/right gripper and left/right/head camera');
      if (clip?.active) throw Error('Stop the active recording first');
      clip = { active: true, cam, side, start: now(), frames: [], curve: [], actions: [] };
      clip.observed = clip.start;
      subscribe({ kind: 'record', cam, side }, ++revision);
      timer = setTimeout(stop, 60000);
      // Give short actions a baseline frame without delaying an ongoing motion.
      if (!moving && !clip.frames.length && !clip.error)
        return new Promise((resolve) => {
          firstFrame = () => {
            clearTimeout(timeout);
            firstFrame = undefined;
            resolve({ json: JSON.stringify(status()) });
          };
          const timeout = setTimeout(firstFrame, 2000);
        });
    } else if (op === 'stop_recording') stop();
    else if (op !== 'recording') throw Error('Unknown recording operation');
    return { json: JSON.stringify(status()) };
  }
  function observe() {
    if (!clip?.active) return;
    clip.previous = clip.observed ?? clip.start;
    clip.observed = now();
  }
  return { sample, request, mark, observe };
}
