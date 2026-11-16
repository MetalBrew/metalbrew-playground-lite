import { createDemoView } from './demo-view.js';
export { loadControllers } from './demo-view.js';
import { createSampler } from './trajectory.js';
import { icon } from './runtime.js';

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const pieces = ['圆形', '三角形', '正方形', '长方形', '椭圆形'];

export function createDemoPlayer({ data, stage, visual, container, exit, assets, intro }) {
  container.innerHTML = `<div class="demo-heading"><button type="button" class="demo-exit">${icon('back', 16)}退出演示</button><h1>XR 遥操演示</h1></div><div class="demo-controls"><button type="button" class="demo-toggle" aria-label="暂停演示">${icon('pause', 25)}</button><input class="demo-seek" type="range" min="0" max="${data.frames.at(-1).t}" step="any" value="0" aria-label="演示播放位置"><span><b class="demo-time">0:00</b><small>${clock(data.frames.at(-1).t)}</small></span></div><p class="demo-copy">${intro}</p><p class="demo-copy">这段演示由真实的 XR 头显遥操录制。如果你有 PICO 或 Quest，也可以完成配置，亲自试试。</p><div class="demo-status" aria-label="场景状态" role="status"></div><small class="demo-credit">Emoji：<a href="https://sketchfab.com/3d-models/emojis-pack-a52508cd240847ad9661afe34f165f10" target="_blank" rel="noopener">Roberto Domínguez</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a></small>`;
  const floating = document.createElement('div'); floating.className = 'demo-floating';
  floating.innerHTML = `<canvas class="demo-player" aria-label="与机器人视角和比例同步的头显、手柄及运动轨迹"></canvas><button type="button" class="demo-expand" aria-label="展开到世界空间" title="展开到世界空间">${icon('expand-text-input', 22)}</button><div class="demo-ended"><button type="button" class="demo-replay" aria-label="重新播放演示">${icon('refresh', 42)}</button></div>`;
  const playback = document.createElement('aside'); playback.className = 'glass panel demo-playback'; playback.setAttribute('aria-label', '演示播放器');
  playback.append(floating, container.querySelector('.demo-controls'));
  container.parentElement.append(playback);
  const collapse = document.createElement('button'); collapse.type = 'button'; collapse.className = 'demo-collapse'; collapse.setAttribute('aria-label', '收缩到浮窗'); collapse.title = '收缩到浮窗'; collapse.innerHTML = icon('collapse-text-input', 22); container.parentElement.append(collapse);
  const view = createDemoView(floating.querySelector('canvas'), assets, data, stage, visual, container, collapse, playback);
  floating.querySelector('.demo-expand').onclick = () => view.setWindow(false);
  collapse.onclick = () => view.setWindow(true);
  const sampler = createSampler(data);
  let playing = false, position = 0, started = performance.now(), disposed = false;
  const toggle = playback.querySelector('.demo-toggle'), seek = playback.querySelector('.demo-seek'), time = playback.querySelector('.demo-time'), status = container.querySelector('.demo-status');
  const rows = data.scene === 'A06_tangram' ? [0, 4, 2, 3, 1].map((i) => [pieces[i], i]) : data.scene === 'A04_popcorn' ? [['装入的爆米花', 'filled']] : data.scene === 'A05_engraving' ? [['雕刻进度', 'engraving']] : data.scene === 'A03_parcel' ? [['传送带速度', 'beltSpeed']] : [];
  status.hidden = rows.length === 0;
  const outputs = rows.map(([name]) => {
    const row = document.createElement('div'), label = document.createElement('span'), value = document.createElement('small');
    label.textContent = name; row.append(label, value); status.append(row); return value;
  });
  function buttons() { const ended = position >= sampler.duration; floating.classList.toggle('ended', ended); toggle.innerHTML = icon(ended ? 'refresh' : playing ? 'pause' : 'play', 25); toggle.setAttribute('aria-label', ended ? '重新播放演示' : playing ? '暂停演示' : '播放演示'); }
  function tick() {
    if (disposed) return;
    if (playing) position = Math.min(sampler.duration, (performance.now() - started) / 1000);
    const frame = sampler.sample(position);
    visual.update(frame); view.update(frame, position);
    stage.renderer.shadowMap.needsUpdate = true;
    seek.value = String(position); time.textContent = clock(position);
    rows.forEach(([, key], i) => {
      const value = data.scene === 'A06_tangram' ? frame.status.pieces?.[key] || '盘外' : key === 'filled' ? `${frame.status.filled ?? 0} / 10` : key === 'engraving' ? `${frame.status.engraving || '准备雕刻'} · ${Math.round((frame.status.progress || 0) * 100)}%` : `${(frame.status.beltSpeed || 0).toFixed(2)} m/s`;
      const complete = value === '已归位' || key === 'filled' && frame.status.filled >= 10;
      if (outputs[i].dataset.value !== value) {
        outputs[i].dataset.value = value; outputs[i].textContent = value === '已归位' ? '已完成' : value;
        if (complete) outputs[i].insertAdjacentHTML('beforeend', icon('check', 16));
        outputs[i].classList.toggle('complete', complete);
      }
    });
    if (position >= sampler.duration && playing) { playing = false; buttons(); stage.setTick(null); }
  }
  toggle.onclick = () => {
    if (playing) { position = Math.min(sampler.duration, (performance.now() - started) / 1000); playing = false; stage.setTick(null); }
    else { if (position >= sampler.duration) { position = 0; view.reset(); } started = performance.now() - position * 1000; playing = true; stage.setTick(tick); }
    buttons(); tick(); stage.invalidate();
  };
  seek.oninput = () => { const from = position; position = Number(seek.value); started = performance.now() - position * 1000; view.scrub(sampler, from, position); tick(); buttons(); stage.invalidate(); };
  floating.querySelector('.demo-replay').onclick = () => toggle.click();
  container.querySelector('.demo-exit').onclick = exit;
  const sidebar = document.querySelector('.right-panels');
  const resize = () => {
    const sidebarBounds = sidebar.getBoundingClientRect(), gap = parseFloat(getComputedStyle(sidebar).rowGap);
    container.style.maxHeight = `${Math.max(0, sidebarBounds.bottom - container.getBoundingClientRect().top - gap - 78)}px`;
    const panel = container.getBoundingClientRect(), catalog = document.querySelector('.catalog').getBoundingClientRect();
    stage.setViewInsets({ left: catalog.width ? catalog.right + 15 : 0, right: innerWidth - panel.left });
    const top = panel.bottom + gap;
    playback.style.left = `${panel.left}px`; playback.style.top = `${top}px`; playback.style.width = `${panel.width}px`;
    playback.style.setProperty('--demo-playback-height', `${Math.max(78, sidebarBounds.bottom - top)}px`);
  };
  const observer = new ResizeObserver(resize); observer.observe(container); window.addEventListener('resize', resize); resize();
  buttons();
  return { tick, play() { started = performance.now() - position * 1000; playing = true; buttons(); stage.setTick(tick); }, dispose({ remove = true } = {}) {
    disposed = true; stage.setTick(null); view.dispose(); playback.inert = true; collapse.remove();
    const opacity = getComputedStyle(playback).opacity, transform = getComputedStyle(playback).transform;
    playback.getAnimations().forEach((animation) => animation.cancel());
    const leaving = playback.animate([{ opacity, transform }, { opacity: 0, transform: 'translateY(12px)' }], { duration: 280, fill: 'forwards', easing: 'cubic-bezier(.2,.8,.2,1)' });
    leaving.onfinish = () => playback.remove();
    const finish = () => { observer.disconnect(); window.removeEventListener('resize', resize); stage.setViewInsets(null); };
    if (remove) { finish(); container.remove(); } else return finish;
  } };
}
