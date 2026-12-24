import { msg } from '../locales/index.js';
import { icon } from './lite-icons.js';

export const playbackTime = (time) =>
  `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`;

export function updatePlaybackButton(button, label, playing, ended) {
  const text = (ended ? msg.playback.replay : playing ? msg.playback.pause : msg.playback.play)(label);
  if (button.getAttribute('aria-label') === text) return;
  button.innerHTML = icon(ended ? 'refresh' : playing ? 'pause' : 'play', 25);
  button.setAttribute('aria-label', text);
  button.title = text;
}

export function playbackControls(duration, label, { step = 'any', playing = false, disabled = false } = {}) {
  const state = disabled ? 'disabled' : '',
    text = (playing ? msg.playback.pause : msg.playback.play)(label);
  return `<div class="demo-controls"><button type="button" class="demo-toggle" aria-label="${text}" title="${text}" ${state}>${icon(playing ? 'pause' : 'play', 25)}</button><input class="demo-seek" type="range" min="0" max="${duration}" step="${step}" value="0" aria-label="${msg.playback.position(label)}" ${state}><span><b class="demo-time">0:00</b><small>${playbackTime(duration)}</small></span></div>`;
}

export function bindPlaybackControls(root) {
  const controls = root.matches('.demo-controls') ? root : root.querySelector('.demo-controls');
  const toggle = controls.querySelector('.demo-toggle'),
    seek = controls.querySelector('.demo-seek');
  const elapsed = controls.querySelector('.demo-time'),
    total = controls.querySelector('small');
  return {
    toggle,
    seek,
    position(time, { value = time, whileSeeking = true } = {}) {
      if ((whileSeeking || !seek.matches(':active')) && seek.valueAsNumber !== value)
        seek.valueAsNumber = value;
      const label = playbackTime(time);
      if (elapsed.textContent !== label) elapsed.textContent = label;
    },
    state(label, playing, ended, disabled = toggle.disabled) {
      if (toggle.disabled !== disabled) toggle.disabled = disabled;
      if (seek.disabled !== disabled) seek.disabled = disabled;
      updatePlaybackButton(toggle, label, playing, ended);
    },
    duration(value, display = value) {
      seek.max = String(value);
      total.textContent = playbackTime(display);
    },
  };
}
