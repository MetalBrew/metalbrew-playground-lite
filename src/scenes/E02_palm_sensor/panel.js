import { msg } from '../../locales/index.js';
import { setPressed } from '../../ui/choice-state.js';
import { bindPlaybackControls, playbackControls } from '../../ui/playback-controls.js';
import { setStatusText } from '../shared/status-panel.js';
import { createContactOverlay, forceScale } from './contact-overlay.js';
import { createPressureMap, pressureScale } from './pressure-map.js';
import './panel.css';

const sideLabel = (side) => side === 'left' ? msg.common.leftHand : msg.common.rightHand;
const faces = { palm: 'palmSide', side: 'side', back: 'back' };
const fingers = { thumb: 'thumb', index: 'index', middle: 'middle', ring: 'ring', pinky: 'little' };
const palmRegions = { wrist: 'palm', thenar_cover: 'thenar', hypothenar_cover: 'hypothenar', midpalm_cover: 'center', adductor_pollicis_cover: 'web' };
const fingerRegions = { palm: 'knuckle', tip: 'tip', distal: 'distal', middle: 'intermediate', proximal: 'proximal' };
const pressureUpdateInterval = 50;
const scalePosition = (pressure) => Math.sqrt(pressure / pressureScale.maxKPa) * 100;
const pressureExplanation = () => msg.contact.explanation(pressureScale.gridMm, pressureScale.sigmaMm);

function surfaceLabel(name) {
  const palm = palmRegions[name];
  if (palm) return msg.contact[palm];
  const [finger, region, segment] = name.split('_');
  if (finger === 'palm' && fingers[region]) return msg.contact[fingers[region]] + msg.contact.pad;
  const part = fingerRegions[region === 'finger' ? segment : region];
  return fingers[finger] && part ? msg.contact[fingers[finger]] + msg.contact[part] : name;
}

function updateSurfaceRows(body, contacts) {
  const surfaces = new Map();
  for (const contact of contacts) {
    const name = surfaceLabel(contact.region) + ' · ' + msg.contact[faces[contact.orientation]];
    const row = surfaces.get(name) ?? { normal: 0, tangential: 0 };
    row.normal += contact.normalForce;
    row.tangential += Math.hypot(...contact.force.map((value, axis) => value - contact.normalForce * contact.normal[axis]));
    surfaces.set(name, row);
  }
  const rows = [...surfaces].sort(([a], [b]) => a.localeCompare(b, document.documentElement.lang));
  if (!rows.length) {
    if (!body.querySelector('[colspan]')) {
      body.replaceChildren();
      const cell = body.insertRow().insertCell();
      cell.colSpan = 3;
      cell.textContent = msg.contact.none;
    }
    return;
  }
  if (body.querySelector('[colspan]')) body.replaceChildren();
  while (body.rows.length > rows.length) body.deleteRow(-1);
  rows.forEach(([name, forces], i) => {
    const row = body.rows[i] ?? body.insertRow();
    for (const [column, value] of [name, forces.normal.toFixed(2), forces.tangential.toFixed(2)].entries()) {
      setStatusText(row.cells[column] ?? row.insertCell(), value);
    }
  });
}

function createContactInspector(container, visual, { period, hold, redraw }) {
  const panel = document.createElement('section');
  panel.className = 'hand-inspector';
  panel.setAttribute('aria-labelledby', 'high-five-contact-title');
  panel.dataset.languageGroup = 'contact';
  const sideOptions = [['auto', msg.contact.follow], ...['left', 'right'].map((side) => [side, sideLabel(side)])];
  const stops = pressureScale.stops.map(({ kPa, color }) => color + ' ' + scalePosition(kPa) + '%').join(', ');
  panel.innerHTML = `
    <h2 class="scene-panel-title" id="high-five-contact-title">${msg.highFive.contactForces}</h2>
    <dl class="hand-measures">
      <div><dt title="${msg.highFive.forceHint}">${msg.highFive.force}</dt><dd data-contact-force></dd></div>
      <div><dt title="${msg.highFive.fingerHint}">${msg.highFive.fingerForce}</dt><dd data-finger-force></dd></div>
    </dl>
    <header class="hand-inspector-heading"><h3>${msg.contact.pressure}</h3><span>${msg.contact.robot}</span></header>
    <div class="segmented choice-group" role="group" aria-label="${msg.contact.trackedHand}">${sideOptions.map(([value, label]) => `<button type="button" data-hand="${value}" aria-pressed="${value === 'auto'}">${label}</button>`).join('')}</div>
    <figure class="pressure-figure">
      <div class="pressure-plot">
        <div class="pressure-view-label" data-hand-label></div>
        <canvas role="img" aria-label="${msg.contact.distribution}"></canvas>
      </div>
      <figcaption>
        <div class="pressure-scale-title"><span>${msg.contact.estimated}</span><span>kPa</span></div>
        <div class="pressure-gradient" style="background:linear-gradient(to right,${stops})"></div>
        <div class="pressure-ticks"><span>0</span><span style="left:${scalePosition(8)}%">8</span><span style="left:${scalePosition(32)}%">32</span><span>≥${pressureScale.maxKPa}</span></div>
      </figcaption>
    </figure>
    <dl class="hand-measures">
      <div><dt>${msg.contact.normal}</dt><dd data-palm-load></dd></div>
      <div><dt>${msg.contact.peak}</dt><dd data-peak-pressure></dd></div>
    </dl>
    <div class="hand-contact-actions"><span data-point-count></span><button type="button" data-contact-hold>${msg.contact.freeze}</button></div>
    <div class="hand-force-key" aria-label="${msg.contact.legend}">
      <span><i class="hand-arrow-key" aria-hidden="true">⟶</i> ${msg.contact.resultant} <small>${forceScale.metresPerNewton * 1000} mm / N</small></span>
      <span><i class="hand-spot-key" style="background:linear-gradient(to right,${forceScale.low},${forceScale.high})" aria-hidden="true"></i> ${msg.contact.point} <small>0–${forceScale.maxNormalForce} N</small></span>
    </div>
    <details class="hand-surface-list"><summary>${msg.contact.bySurface}</summary>
      <p>${msg.contact.forceHint}</p>
      <table><thead><tr><th>${msg.contact.region}</th><th>${msg.contact.normalUnit}</th><th>${msg.contact.tangentialUnit}</th></tr></thead><tbody></tbody></table>
    </details>
    <details class="pressure-method"><summary>${msg.contact.estimation}</summary>
      <p>${pressureExplanation()}</p>
    </details>`;
  container.appendChild(panel);
  const overlay = createContactOverlay(visual);
  const canvas = panel.querySelector('canvas'), map = createPressureMap(canvas);
  const controls = [...panel.querySelectorAll('[data-hand]')];
  const table = panel.querySelector('.hand-surface-list');
  const body = table.querySelector('tbody');
  const label = panel.querySelector('[data-hand-label]');
  const pointCount = panel.querySelector('[data-point-count]');
  const palmLoad = panel.querySelector('[data-palm-load]');
  const peak = panel.querySelector('[data-peak-pressure]');
  const contactForce = panel.querySelector('[data-contact-force]'), fingerForce = panel.querySelector('[data-finger-force]');
  let mode = 'auto', side = 'left', lastStatus, lastPressure = -Infinity;

  function drawPressure(hand, now) {
    lastPressure = now;
    const pressure = map.update(hand, side);
    setStatusText(label, sideLabel(side) + msg.contact.suffix);
    setStatusText(pointCount, msg.contact.hand + pressure.handForce.toFixed(2) + ' N · ' + hand.contacts.length + msg.contact.points);
    setStatusText(palmLoad, pressure.mappedForce.toFixed(2) + ' N');
    setStatusText(peak, pressure.peakKPa.toFixed(1) + ' kPa');
  }

  function update(status, immediate = false) {
    const nextSide = mode === 'auto' ? (status.phase < period / 2 ? 'left' : 'right') : mode;
    const sideChanged = side !== nextSide;
    if (lastStatus === status && !sideChanged && !immediate) return;
    lastStatus = status;
    side = nextSide;
    const hand = status.hands[side];
    overlay.update(hand);
    setStatusText(contactForce, status.contactForce.toFixed(1) + ' N');
    setStatusText(fingerForce, status.fingerForce.toFixed(1) + ' N');
    const now = performance.now();
    if (immediate || sideChanged || now - lastPressure >= pressureUpdateInterval) {
      drawPressure(hand, now);
      if (table.open) updateSurfaceRows(body, hand.contacts);
    }
  }

  for (const control of controls) {
    control.addEventListener('click', () => {
      if (mode === control.dataset.hand) return;
      mode = control.dataset.hand;
      for (const option of controls) setPressed(option, option === control);
      if (lastStatus) update(lastStatus, true);
      redraw();
    });
  }
  table.addEventListener('toggle', () => {
    if (table.open && lastStatus) updateSurfaceRows(body, lastStatus.hands[side].contacts);
  });
  panel.querySelector('[data-contact-hold]').addEventListener('click', () => hold(side));
  function localize() {
    setStatusText(panel.querySelector('.pressure-method p'), pressureExplanation());
    if (lastStatus) update(lastStatus, true);
  }
  const resize = new ResizeObserver(() => {
    if (lastStatus) drawPressure(lastStatus.hands[side], performance.now());
  });
  resize.observe(canvas);
  return { update, localize, dispose() { resize.disconnect(); overlay.dispose(); panel.remove(); } };
}

export function mountSimulationPanel(detail, visual, session, { config, redraw, transitionCamera, observe, onError, setPlaying }) {
  const { duration } = session;
  const controls = document.createElement('section');
  controls.className = 'high-five-playback';
  controls.setAttribute('aria-labelledby', 'high-five-playback-title');
  controls.dataset.languageGroup = 'highFive';
  controls.innerHTML = `
    <h2 class="scene-panel-title" id="high-five-playback-title">${msg.highFive.playback}</h2>
    ${playbackControls(duration, msg.catalog.highFive, { playing: true })}
    <div class="high-five-actions">
      <button type="button" data-restart>${msg.highFive.restart}</button>
      ${config.detailCamera ? `<button type="button" data-view aria-pressed="false">${msg.highFive.closeUp}</button>` : ''}
    </div>`;
  detail.append(controls);
  const inspector = createContactInspector(detail, visual, { period: duration, hold: (side) => jump(duration * (side === 'left' ? 0.25 : 0.75)), redraw });
  const player = bindPlaybackControls(controls);
  let playing = true, requestedTime, revision = 0;

  function update(status, immediate = false) {
    player.state(msg.catalog.highFive, playing);
    const atEnd = !playing && Math.abs(status.time - duration) < session.timestep;
    player.position(requestedTime ?? (atEnd ? duration : status.phase), { whileSeeking: false });
    inspector.update(status, immediate);
    observe({ time: status.time, paused: !playing });
  }

  function play(value) {
    playing = value;
    setPlaying(playing && requestedTime === undefined);
    update(session.status, true);
  }

  async function jump(seconds) {
    const request = ++revision;
    requestedTime = seconds;
    play(false);
    try {
      const status = await session.seek(seconds);
      if (request !== revision) return;
      requestedTime = undefined;
      setPlaying(playing);
      update(status, true);
      redraw();
    } catch (error) {
      if (request !== revision || error.name === 'AbortError') return;
      requestedTime = undefined;
      onError(error);
    }
  }

  player.toggle.onclick = () => play(!playing);
  player.seek.onchange = () => void jump(player.seek.valueAsNumber);
  controls.querySelector('[data-restart]').onclick = () => {
    revision++;
    requestedTime = undefined;
    session.reset();
    play(true);
    redraw();
  };
  const view = controls.querySelector('[data-view]');
  if (view) view.onclick = () => {
    const close = view.getAttribute('aria-pressed') !== 'true';
    setPressed(view, close);
    view.textContent = close ? msg.highFive.panorama : msg.highFive.closeUp;
    transitionCamera(close ? config.detailCamera : config.camera);
  };
  function localize() {
    player.state(msg.catalog.highFive, playing);
    player.seek.setAttribute('aria-label', msg.playback.position(msg.catalog.highFive));
    inspector.localize();
  }
  window.addEventListener('languagechange', localize);
  play(true);
  return { update, dispose() { revision++; window.removeEventListener('languagechange', localize); inspector.dispose(); controls.remove(); } };
}
