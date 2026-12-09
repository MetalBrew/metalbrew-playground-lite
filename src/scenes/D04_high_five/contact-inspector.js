import { createContactOverlay, forceScale } from './contact-overlay.js';
import { createPressureMap, pressureScale } from './pressure-map.js';
import './contact-inspector.css';

const sides = { left: '左手', right: '右手' };
const faces = { palm: '掌侧', side: '侧面', back: '背侧' };
const sideOptions = [['auto', '跟随击掌'], ...Object.entries(sides)];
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
  const rows = [...surfaces].sort(([a], [b]) => a.localeCompare(b, 'zh-CN'));
  if (!rows.length) {
    if (!body.querySelector('[colspan]')) {
      body.replaceChildren();
      const cell = body.insertRow().insertCell();
      cell.colSpan = 3;
      cell.textContent = '当前无接触';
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
  panel.setAttribute('aria-label', '银色机器人手部接触');
  const stops = pressureScale.stops.map(({ kPa, color }) => color + ' ' + scalePosition(kPa) + '%').join(', ');
  panel.innerHTML = `
    <header class="hand-inspector-heading"><h2>掌面压力图</h2><span>银色机器人</span></header>
    <div class="hand-selection" role="group" aria-label="观察的手">${sideOptions.map(([value, label]) => `<button type="button" data-hand="${value}" aria-pressed="${value === 'auto'}">${label}</button>`).join('')}</div>
    <figure class="pressure-figure">
      <div class="pressure-plot">
        <div class="pressure-view-label" data-hand-label></div>
        <canvas role="img" aria-label="所选手掌与五指的实时二维压力分布"></canvas>
      </div>
      <figcaption>
        <div class="pressure-scale-title"><span>估算压力</span><span>kPa</span></div>
        <div class="pressure-gradient" style="background:linear-gradient(to right,${stops})"></div>
        <div class="pressure-ticks"><span>0</span><span style="left:${scalePosition(8)}%">8</span><span style="left:${scalePosition(32)}%">32</span><span>≥${pressureScale.maxKPa}</span></div>
      </figcaption>
    </figure>
    <div class="hand-measures">
      <div><span>掌侧法向力</span><strong data-palm-load></strong></div>
      <div><span>掌侧峰压</span><strong data-peak-pressure></strong></div>
    </div>
    <div class="hand-contact-actions"><span data-point-count></span><button type="button" data-contact-hold>定格接触</button></div>
    <div class="hand-force-key" aria-label="三维接触力图例">
      <span><i class="hand-arrow-key" aria-hidden="true">⟶</i> 合力方向 <small>${forceScale.metresPerNewton * 1000} mm / N</small></span>
      <span><i class="hand-spot-key" style="background:linear-gradient(to right,${forceScale.low},${forceScale.high})" aria-hidden="true"></i> 单点法向力 <small>0–${forceScale.maxNormalForce} N</small></span>
    </div>
    <details class="hand-surface-list"><summary>各接触面受力</summary>
      <p>同一表面的法向力、切向力分别按大小相加。其余表面当前受力为零。</p>
      <table><thead><tr><th>部位</th><th>法向 N</th><th>切向 N</th></tr></thead><tbody></tbody></table>
    </details>
    <details class="pressure-method"><summary>压力如何估算</summary>
      <p>把掌侧接触点的法向力投影到随手移动的平面，在手形轮廓内按高斯分布摊开。网格 ${pressureScale.gridMm} mm，标准差 ${pressureScale.sigmaMm} mm。图上压力对面积的积分等于掌侧法向力。背侧和侧面接触保留在三维视图及受力表中。</p>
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
    setText(label, sides[side] + ' · 掌侧');
    setText(pointCount, '全手 ' + pressure.handForce.toFixed(2) + ' N · ' + hand.contacts.length + ' 个接触点');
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
