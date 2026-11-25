import './panel.css';

export const intro = `<h1>插座插接</h1>
<p>用夹爪拿起插头，对准两孔或三孔垂直插入。遇到安全门阻力后继续施力，直至插头底面贴合插座。</p>
<p>按下船型开关的「I」端通电，按下「O」端断电。</p>`;

const glyph = `<svg viewBox="0 0 28 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
  <path data-pins="upper" d="M9 5v5m10-5v5"/>
  <path data-pins="lower" d="M14 5v5m-6 5 3 4m9-4-3 4"/>
</svg>`;

export const panel = () => `<div class="plug-strip">
  <div class="plug-strip-header"><strong>插排</strong><span data-strip-power data-active="false"><i></i><span>电源关闭</span></span></div>
  <div class="plug-strip-housing">${[1, 2, 3, 4].map((slot) => `<span class="plug-strip-outlet" data-slot="${slot}" data-plug="-1" data-active="false" aria-label="${slot} 号插座，空闲">${glyph}<i></i></span>`).join('')}</div>
</div>`;

export function observe(status, { detail }) {
  if (!status.plugInsertion) return;
  const { powered, outlets } = status.plugInsertion;
  const power = detail.querySelector('[data-strip-power]');
  if (!power) return;
  if ((power.dataset.active === 'true') !== powered) {
    power.dataset.active = String(powered);
    power.lastElementChild.textContent = powered ? '电源开启' : '电源关闭';
  }
  detail.querySelectorAll('[data-slot]').forEach((outlet, i) => {
    const kind = outlets[i];
    const active = powered && kind >= 0;
    if (+outlet.dataset.plug === kind && (outlet.dataset.active === 'true') === active) return;
    outlet.dataset.plug = String(kind);
    outlet.dataset.active = String(active);
    outlet.setAttribute('aria-label', `${i + 1} 号插座，${kind < 0 ? '空闲' : kind === 0 ? '已接入两脚插头' : '已接入三脚插头'}${active ? '，已通电' : ''}`);
  });
}
