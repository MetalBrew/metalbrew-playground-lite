import { escape } from '../../../ui/escape.js';

export function scoreView(container, { tracks, bpm, seconds, events }) {
  const rows = Math.min(tracks.length, 6);
  const lanes = Array.from({ length: rows }, (_, i) => {
    const names = tracks.filter((_, index) => index % rows === i);
    return `<div class="studio-lane" title="${escape(names.join(', '))}"><span>${escape(names[0])}</span><canvas width="1000" height="30"></canvas></div>`;
  });
  container.setAttribute('aria-label', `Walzer · ${Math.round(bpm)} BPM · ${tracks.join(', ')}`);
  container.innerHTML = lanes.join('') + '<div class="studio-beat"></div>';
  const contexts = Array.from(container.querySelectorAll('canvas'), (canvas, i) => {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = (i + 1) % 3 === 0 ? '#f1b857' : i % 2 ? '#b398f0' : '#09b599';
    return ctx;
  });
  const scale = 1000 / seconds;
  for (const [time, length, track, pitch, velocity] of events) {
    const ctx = contexts[track % rows];
    const y = 16 - Math.min(12, Math.max(0, ((pitch ?? 60) - 36) / 4));
    ctx.globalAlpha = Math.min(1, 0.4 + velocity * 0.6);
    ctx.fillRect(time * scale, y, Math.max(2, length * scale * 0.94), 10);
  }
}
