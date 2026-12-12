import { msg } from '../../language.js';
import { createContactOverlay, forceScale } from './contact-overlay.js';
import { createPressureMap, pressureScale } from './pressure-map.js';
import './contact-inspector.css';

const sides = { left: msg.common.leftHand, right: msg.common.rightHand };
const faces = { palm: msg.contact.palmSide, side: msg.contact.side, back: msg.contact.back };
const sideOptions = [['auto', msg.contact.follow], ...Object.entries(sides)];
const scalePosition = (pressure) => Math.sqrt(pressure / pressureScale.maxKPa) * 100;

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function updateSurfaceRows(body, contacts) {
  const surfaces = new Map();
  for (const contact of contacts) {
    const name = (contact.label ?? contact.surface) + ' · ' + faces[contact.orientation];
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
      setText(row.cells[column] ?? row.insertCell(), value);
    }
  });
}

export function createContactInspector(container, visual, { period, hold, redraw }) {
  const panel = document.createElement('section');
  panel.className = 'hand-inspector';
  panel.setAttribute('aria-label', msg.contact.title);
  const stops = pressureScale.stops.map(({ kPa, color }) => color + ' ' + scalePosition(kPa) + '%').join(', ');
  panel.innerHTML = `
    <header class="hand-inspector-heading"><h2>${msg.contact.pressure}</h2><span>${msg.contact.silver}</span></header>
    <div class="hand-selection" role="group" aria-label="${msg.contact.trackedHand}">${sideOptions.map(([value, label]) => `<button type="button" data-hand="${value}" aria-pressed="${value === 'auto'}">${label}</button>`).join('')}</div>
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
    <div class="hand-measures">
      <div><span>${msg.contact.normal}</span><strong data-palm-load></strong></div>
      <div><span>${msg.contact.peak}</span><strong data-peak-pressure></strong></div>
    </div>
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
      <p>${msg.contact.explanation(pressureScale.gridMm, pressureScale.sigmaMm)}</p>
    </details>`;
  container.appendChild(panel);
  const overlay = createContactOverlay(visual);
  const map = createPressureMap(panel.querySelector('canvas'));
  const controls = [...panel.querySelectorAll('[data-hand]')];
  const table = panel.querySelector('.hand-surface-list');
  const body = table.querySelector('tbody');
  const label = panel.querySelector('[data-hand-label]');
  const pointCount = panel.querySelector('[data-point-count]');
  const palmLoad = panel.querySelector('[data-palm-load]');
  const peak = panel.querySelector('[data-peak-pressure]');
  let mode = 'auto', side = 'left', lastStatus;

  function update(status) {
    const nextSide = mode === 'auto' ? (status.phase < period / 2 ? 'left' : 'right') : mode;
    if (lastStatus === status && side === nextSide) return;
    lastStatus = status;
    side = nextSide;
    const hand = status.hands[side];
    overlay.update(hand);
    const pressure = map.update(hand, side);
    setText(label, sides[side] + msg.contact.suffix);
    setText(pointCount, msg.contact.hand + pressure.handForce.toFixed(2) + ' N · ' + hand.contacts.length + msg.contact.points);
    setText(palmLoad, pressure.mappedForce.toFixed(2) + ' N');
    setText(peak, pressure.peakKPa.toFixed(1) + ' kPa');
    if (table.open) updateSurfaceRows(body, hand.contacts);
  }

  for (const control of controls) {
    control.addEventListener('click', () => {
      mode = control.dataset.hand;
      for (const option of controls) option.setAttribute('aria-pressed', String(option === control));
      if (lastStatus) update(lastStatus);
      redraw();
    });
  }
  table.addEventListener('toggle', () => {
    if (table.open && lastStatus) updateSurfaceRows(body, lastStatus.hands[side].contacts);
  });
  panel.querySelector('[data-contact-hold]').addEventListener('click', () => hold(side));
  return { update, dispose() { overlay.dispose(); map.dispose?.(); panel.remove(); } };
}
