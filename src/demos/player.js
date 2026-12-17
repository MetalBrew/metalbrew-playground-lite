import { msg } from '../locales/index.js';
import { createDemoView } from './view.js';
export { loadControllers } from './view.js';
import { createSampler } from './trajectory.js';
import { icon } from '../ui/lite-icons.js';
import { motion } from '../ui/lite-motion.js';
import { bindPlaybackControls, playbackControls } from '../ui/playback-controls.js';

const demoStatus = import.meta.glob('../scenes/*/demo-status.js', { eager: true, import: 'default' });

export function createDemoPlayer({ data, stage, visual, container, exit, assets, intro, statusPanel, observe, camera, wristControls, refreshWristCameras, syncViewInsets }) {
  container.innerHTML = `<div class="demo-heading"><button type="button" class="demo-exit">${msg.demo.exit(icon('back', 16))}</button><h1>${msg.demo.xrTitle}</h1></div>${playbackControls(data.frames.at(-1).t, msg.demo.title, { playing: true })}${intro ? `<p class="demo-copy">${intro}</p>` : ''}<p class="demo-copy">${msg.demo.recorded}<span class="demo-desktop-copy">${msg.demo.setupHeadset}</span></p>${statusPanel ? `<div class="demo-scene-status" aria-label="${msg.demo.sceneStatus}">${statusPanel}</div>` : `<div class="demo-status" aria-label="${msg.demo.sceneStatus}" role="status"></div>`}${wristControls}<small class="demo-credit">Emoji · <a href="https://sketchfab.com/3d-models/emojis-pack-a52508cd240847ad9661afe34f165f10" target="_blank" rel="noopener">Roberto Domínguez</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a></small>`;
  const floating = document.createElement('div'); floating.className = 'demo-floating';
  floating.innerHTML = `<canvas class="demo-player" aria-label="${msg.demo.aligned}"></canvas><button type="button" class="demo-expand" aria-label="${msg.demo.expand}" title="${msg.demo.expand}">${icon('expand-text-input', 22)}</button><div class="demo-ended"><button type="button" class="demo-replay" aria-label="${msg.demo.replay}">${icon('refresh', 42)}</button></div>`;
  const playback = document.createElement('aside'); playback.className = 'glass panel demo-playback'; playback.setAttribute('aria-label', msg.demo.player);
  playback.append(floating, container.querySelector('.demo-controls'));
  const drawer = container.parentElement;
  drawer.before(playback);
  const collapse = document.createElement('button'); collapse.type = 'button'; collapse.className = 'demo-collapse'; collapse.setAttribute('aria-label', msg.demo.minimize); collapse.title = msg.demo.minimize; collapse.innerHTML = icon('collapse-text-input', 22); drawer.after(collapse);
  const view = createDemoView(floating.querySelector('canvas'), assets, data, stage, visual, container, collapse, playback, camera);
  floating.querySelector('.demo-expand').onclick = () => view.setWindow(false);
  collapse.onclick = () => view.setWindow(true);
  const sampler = createSampler(data);
  let playing = false, position = 0, started = performance.now(), disposed = false;
  const controls = bindPlaybackControls(playback), { toggle, seek } = controls;
  const status = container.querySelector('.demo-status, .demo-scene-status');
  const rows = demoStatus[`../scenes/${data.scene}/demo-status.js`] ?? [];
  status.hidden = !statusPanel && rows.length === 0;
  const outputs = rows.map(({ label }) => {
    const row = document.createElement('div'), caption = document.createElement('span'), value = document.createElement('small');
    caption.textContent = label(); row.append(caption, value); status.append(row); return value;
  });
  function buttons() { const ended = position >= sampler.duration; floating.classList.toggle('ended', ended); controls.state(msg.demo.title, playing, ended); }
  function tick() {
    if (disposed) return;
    if (playing) position = Math.min(sampler.duration, (performance.now() - started) / 1000);
    const frame = sampler.sample(position);
    visual.update(frame); view.update(frame, position);
    observe?.(frame.status, status);
    controls.position(position);
    rows.forEach((row, i) => {
      const value = row.value(frame.status);
      const complete = row.complete?.(frame.status) ?? false;
      if (outputs[i].dataset.value !== value) {
        outputs[i].dataset.value = value; outputs[i].textContent = value;
        if (complete) outputs[i].insertAdjacentHTML('beforeend', icon('check', 16));
        outputs[i].classList.toggle('complete', complete);
      }
    });
    if (!playing) return;
    if (position < sampler.duration) stage.invalidate();
    else { playing = false; buttons(); stage.setTick(null); }
  }
  toggle.onclick = () => {
    if (playing) { position = Math.min(sampler.duration, (performance.now() - started) / 1000); playing = false; stage.setTick(null); }
    else { if (position >= sampler.duration) { position = 0; view.reset(); } started = performance.now() - position * 1000; playing = true; stage.setTick(tick); }
    buttons(); tick(); refreshWristCameras(); stage.invalidate();
  };
  seek.oninput = () => { const from = position; position = Number(seek.value); started = performance.now() - position * 1000; view.scrub(sampler, from, position); tick(); buttons(); refreshWristCameras(); stage.invalidate(); };
  floating.querySelector('.demo-replay').onclick = () => toggle.click();
  container.querySelector('.demo-exit').onclick = exit;
  const sidebar = document.querySelector('.right-panels');
  const resize = () => {
    if (document.body.classList.contains('mobile-workspace')) {
      container.style.removeProperty('max-height');
      playback.style.removeProperty('left');
      playback.style.removeProperty('top');
      playback.style.removeProperty('width');
      if (playback.classList.contains('expanded')) view.setWindow(false);
      syncViewInsets();
      return;
    }
    const sidebarBounds = sidebar.getBoundingClientRect(), gap = parseFloat(getComputedStyle(sidebar).rowGap);
    container.style.maxHeight = `${Math.max(0, sidebarBounds.bottom - container.getBoundingClientRect().top - gap - 78)}px`;
    const panel = container.getBoundingClientRect(), catalog = document.querySelector('.catalog').getBoundingClientRect();
    stage.setViewInsets({ left: catalog.width ? catalog.right + 15 : 0, right: innerWidth - panel.left });
    const top = panel.bottom + gap;
    playback.style.left = `${panel.left}px`; playback.style.top = `${top}px`; playback.style.width = `${panel.width}px`;
    playback.style.setProperty('--demo-playback-height', `${Math.max(78, sidebarBounds.bottom - top)}px`);
  };
  const observer = new ResizeObserver(resize); observer.observe(container); observer.observe(drawer, { box: 'border-box' }); window.addEventListener('resize', resize); resize();
  buttons();
  return { tick, play() { started = performance.now() - position * 1000; playing = true; buttons(); stage.setTick(tick); }, dispose({ remove = true } = {}) {
    disposed = true; stage.setTick(null); view.dispose(); collapse.remove();
    if (motion.reduced()) playback.remove();
    else {
      if (document.body.classList.contains('mobile-workspace')) playback.style.bottom = getComputedStyle(playback).bottom;
      playback.inert = true;
      const { opacity, transform } = getComputedStyle(playback);
      playback.getAnimations().forEach((animation) => animation.cancel());
      const leaving = playback.animate([{ opacity, transform }, { opacity: 0, transform: 'translateY(12px)' }], { ...motion.panel, fill: 'forwards' });
      void leaving.finished.catch(() => {}).then(() => playback.remove());
    }
    const finish = () => { observer.disconnect(); window.removeEventListener('resize', resize); stage.setViewInsets(null); };
    if (remove) { finish(); container.remove(); } else return finish;
  } };
}
