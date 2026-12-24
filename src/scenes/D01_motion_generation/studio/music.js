import { escape } from '../../../authoring/panels.js';

export function scoreView(music) {
  const { tracks, bpm, seconds, events } = music.timeline;
  const rows = Math.min(tracks.length, 6);
  const lanes = Array.from({ length: rows }, (_, i) => {
    const names = tracks.filter((_, index) => index % rows === i);
    const notes = events
      .filter((event) => event[2] % rows === i)
      .map(([time, length, , pitch, velocity]) => {
        const y = 2 + (1 - Math.min(1, Math.max(0, ((pitch ?? 60) - 36) / 48))) * 6;
        return `<rect x="${(time / seconds) * 500}" y="${y}" width="${Math.max(1, (length / seconds) * 470)}" height="5" opacity="${Math.min(1, 0.4 + velocity * 0.6)}" rx="1"/>`;
      });
    return `<div class="studio-lane" title="${escape(names.join(', '))}"><span>${escape(names[0])}</span><svg viewBox="0 0 500 15" preserveAspectRatio="none" aria-hidden="true">${notes.join('')}</svg></div>`;
  });
  return `<section class="studio-score" role="img" aria-label="Walzer · ${Math.round(bpm)} BPM · ${escape(tracks.join(', '))}">${lanes.join('')}<div class="studio-beat"></div></section>`;
}
