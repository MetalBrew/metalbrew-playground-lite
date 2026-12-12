import './panel.css';

export const intro = `<h1>插座插接</h1>
<p>从桌上拿起一个插头，找准它的朝向，对齐排插上的孔位，再把它平稳地插到底。两脚充电器和带线的三脚插头需要不同的抓取方式，拖动线缆也会影响插头的位置。</p>
<p>这个场景展示了机器人怎样在狭小的位置完成对准、插入和拔出。插脚碰到安全门时有一段阻力，夹爪要保持插头端正，才能继续压入。操作完毕，用夹爪拨动排插开关，看看哪些插座已经接通。</p>
<h2>可以试试</h2>
<ul><li>分别拿起两脚和三脚插头，转到正确朝向后垂直插入。</li><li>把插头沿插入方向拔出，试着让线缆绕开旁边的充电器。</li><li>按下开关的「I」端通电，再按「O」端断电，观察插排面板上的状态。</li></ul>`;

const glyph = `<svg viewBox="0 0 28 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
  <path data-pins="upper" d="M9 5v5m10-5v5"/>
  <path data-pins="lower" d="M14 5v5m-6 5 3 4m9-4-3 4"/>
</svg>`;

export const panel = () => `<div class="scene-status-card plug-strip">
  <div class="scene-status-row plug-strip-header"><strong>插排</strong><span data-strip-power data-active="false"><i class="scene-status-dot" aria-hidden="true"></i><span>电源关闭</span></span></div>
  <div class="plug-strip-housing">${[1, 2, 3, 4].map((slot) => `<span class="plug-strip-outlet" data-slot="${slot}" data-plug="-1" data-active="false" aria-label="${slot} 号插座，空闲">${glyph}<i class="scene-status-dot" aria-hidden="true"></i></span>`).join('')}</div>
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
