// Tracks are sparse offsets (radians) from the SIM home pose. Compose by joint, then bound once.
export function motionMixer(robot, actions) {
  const { home, lower, upper, joint_names: names } = robot;
  const clips = new Map();
  let speech;
  for (const [id, action] of Object.entries(actions)) {
    const { seconds, tracks, loop = false, speaking = false, description = '' } = action;
    if (typeof loop !== 'boolean' || typeof speaking !== 'boolean' || typeof description !== 'string')
      throw Error('Invalid motion metadata · ' + id);
    if (speaking && (speech || !loop)) throw Error('Expected one looping speech motion · ' + id);
    if (!(Number.isFinite(seconds) && seconds > 0 && seconds <= 60 && tracks && Object.keys(tracks).length))
      throw Error('Invalid motion · ' + id);
    const curves = Object.entries(tracks).map(([name, points]) => {
      const i = names.indexOf(name);
      if (
        i < 0 ||
        !Array.isArray(points) ||
        points.length < 2 ||
        !points.every(Number.isFinite) ||
        points[0] !== 0 ||
        points.at(-1) !== 0
      )
        throw Error('Invalid track · ' + id + ' / ' + name);
      return { i, points };
    });
    const clip = { id, seconds, curves, loop };
    clips.set(id, clip);
    if (speaking) speech = clip;
  }
  let queue = [],
    talking = false,
    speechTime = 0,
    accents = [],
    accentTime = 0,
    elapsed = 0,
    previous,
    fade = 0,
    clock = 0;
  const pose = Float64Array.from(home);
  function transition() {
    previous = pose.slice();
    fade = 0;
  }
  function blend(clip, time, masked) {
    for (const { i, points } of clip.curves) {
      if (masked?.has(i)) continue;
      const x = Math.min(1, time / clip.seconds) * (points.length - 1);
      const a = Math.min(points.length - 2, Math.floor(x)),
        u = x - a;
      pose[i] += points[a] + (points[a + 1] - points[a]) * u * u * (3 - 2 * u);
    }
  }
  function partsFor(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 6 || !ids.every((id) => clips.has(id)))
      throw Error('Unknown motion · ' + ids);
    return [...new Set(ids)].map((id) => clips.get(id));
  }
  const masked = new Set();
  function speaking(active) {
    if (active === talking) return;
    talking = active;
    speechTime = 0;
    accents = [];
    if (!queue.length) transition();
  }
  function express(ids) {
    if (!talking || queue.length) return false;
    accents = partsFor(ids);
    accentTime = 0;
    transition();
    return true;
  }
  function play(groups, loop = false) {
    if (typeof loop !== 'boolean' || !Array.isArray(groups) || groups.length > 12)
      throw Error('Invalid sequence');
    const next = groups.map((ids) => {
      const parts = partsFor(ids);
      return { parts, duration: Math.max(...parts.map((p) => p.seconds)) };
    });
    if (loop) {
      if (next.length !== 1 || !next[0].parts.every((p) => p.loop))
        throw Error('Expected one loopable group');
      next[0].loop = true;
    }
    transition();
    elapsed = 0;
    accents = [];
    queue = next;
  }
  function step(dt) {
    clock += dt;
    if (talking) speechTime += dt;
    accentTime += dt;
    elapsed += dt;
    while (queue.length && !queue[0].loop && elapsed >= queue[0].duration) {
      elapsed -= queue.shift().duration;
      if (!queue.length && talking) transition();
    }
    fade = Math.min(1, fade + dt / 0.22);
    pose.set(home);
    const idle = clips.get('breathe');
    const group = queue[0];
    if (idle && !group?.parts.includes(idle) && !accents.includes(idle)) blend(idle, clock % idle.seconds);
    if (group) {
      for (const part of group.parts) blend(part, group.loop ? elapsed % part.seconds : elapsed);
    } else if (talking) {
      for (let i = accents.length - 1; i >= 0; i--) {
        if (!accents[i].loop && accentTime >= accents[i].seconds) {
          accents.splice(i, 1);
          transition();
        }
      }
      masked.clear();
      for (const part of accents) {
        for (const curve of part.curves) masked.add(curve.i);
        blend(part, accentTime % part.seconds);
      }
      if (speech) blend(speech, speechTime % speech.seconds, masked);
    }
    for (let i = 0; i < pose.length; i++) {
      if (previous && fade < 1)
        pose[i] = previous[i] + (pose[i] - previous[i]) * fade * fade * (3 - 2 * fade);
      pose[i] = Math.max(lower[i], Math.min(upper[i], pose[i]));
    }
    return pose;
  }
  return {
    play,
    speaking,
    express,
    step,
    get looping() {
      return queue[0]?.loop ? queue[0].parts.map((part) => part.id) : [];
    },
    get running() {
      return !!queue.length;
    },
  };
}
