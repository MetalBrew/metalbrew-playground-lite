import { tools, closed, travel } from '../../../authoring/motion-joints.js';

export function formatDirect({ duration, loop, tracks }) {
  const fields = JSON.stringify({ duration, loop, tracks }, null, 2);
  return fields.replace(/\[\n +(-?[\d.eE+-]+),\n +(-?[\d.eE+-]+)\n +\]/g, '[$1, $2]');
}

export function adaptSource(source) {
  const motion = JSON.parse(source);
  const { tracks } = motion;
  let changed = false;
  for (const { drive, hand } of tools) {
    if (!tracks[drive]) continue;
    hand.forEach((name, i) => {
      if (closed[i]) tracks[name] = tracks[drive].map(([t, q]) => [t, closed[i] * (q / travel)]);
    });
    delete tracks[drive];
    changed = true;
  }
  return changed ? formatDirect(motion) : source;
}
