import { tools, grip, closed, travel } from '../../../authoring/motion-joints.js';

export function formatDirect({ duration, loop, tracks }) {
  const fields = JSON.stringify({ duration, loop, tracks }, null, 2);
  return fields.replace(/\[\n +(-?[\d.eE+-]+),\n +(-?[\d.eE+-]+)\n +\]/g, '[$1, $2]');
}

export function adaptSource(source, robot) {
  const motion = JSON.parse(source);
  const { tracks } = motion;
  let changed = false;
  for (const { drive, hand } of tools) {
    if (robot.joint_names.includes(drive)) {
      const curves = hand.map((name) => tracks[name]);
      if (!curves.some(Boolean)) continue;
      const times = new Set();
      for (const curve of curves) if (curve) for (const [time] of curve) times.add(time);
      const indices = new Uint32Array(hand.length);
      tracks[drive] = Array.from(times).sort((a, b) => a - b).map((time) => [
        time,
        grip((i) => {
          const curve = curves[i];
          if (!curve) return 0;
          while (curve[indices[i] + 1][0] < time) indices[i]++;
          const [a, x] = curve[indices[i]], [b, y] = curve[indices[i] + 1];
          return x + (y - x) * ((time - a) / (b - a));
        }),
      ]);
      for (const name of hand) delete tracks[name];
    } else if (tracks[drive]) {
      hand.forEach((name, i) => {
        if (closed[i]) tracks[name] = tracks[drive].map(([t, q]) => [t, closed[i] * (q / travel)]);
      });
      delete tracks[drive];
    } else continue;
    changed = true;
  }
  return changed ? formatDirect(motion) : source;
}
