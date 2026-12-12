import { msg } from './language.js';
import { icon } from './runtime.js';

export const playbackTime = (time) => `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`;

export function updatePlaybackButton(button, label, playing, ended) {
  const text = (ended ? msg.playback.replay : playing ? msg.playback.pause : msg.playback.play)(label);
  if (button.getAttribute('aria-label') === text) return;
  button.innerHTML = icon(ended ? 'refresh' : playing ? 'pause' : 'play', 25);
  button.setAttribute('aria-label', text);
  button.title = text;
}

export function playbackControls(duration, label, { step = 'any', playing = false, disabled = false } = {}) {
  const state = disabled ? 'disabled' : '', text = (playing ? msg.playback.pause : msg.playback.play)(label);
  return `<div class="demo-controls"><button type="button" class="demo-toggle" aria-label="${text}" title="${text}" ${state}>${icon(playing ? 'pause' : 'play', 25)}</button><input class="demo-seek" type="range" min="0" max="${duration}" step="${step}" value="0" aria-label="${msg.playback.position(label)}" ${state}><span><b class="demo-time">0:00</b><small>${playbackTime(duration)}</small></span></div>`;
}
