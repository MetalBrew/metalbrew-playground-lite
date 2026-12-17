import { msg } from '../../locales/index.js';
import { bindStatusPanel, setStatusData, setStatusText } from '../shared/status-panel.js';
import './panel.css';

export const intro = `<h1>${msg.plugs.title}</h1>
<p>${msg.plugs.description}</p>
<p>${msg.plugs.challenge}</p>
<h2>${msg.common.tryIt}</h2>
<ul><li>${msg.plugs.insert}</li><li>${msg.plugs.remove}</li><li>${msg.plugs.switch}</li></ul>`;

const glyph = `<svg viewBox="0 0 28 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
  <path data-pins="upper" d="M9 5v5m10-5v5"/>
  <path data-pins="lower" d="M14 5v5m-6 5 3 4m9-4-3 4"/>
</svg>`;

export const panel = () => `<div class="scene-status-card plug-strip">
  <div class="scene-status-row plug-strip-header"><strong>${msg.plugs.strip}</strong><span data-strip-power data-active="false"><i class="scene-status-dot" aria-hidden="true"></i><span>${msg.plugs.off}</span></span></div>
  <div class="plug-strip-housing">${[1, 2, 3, 4].map((slot) => `<span class="plug-strip-outlet" data-slot="${slot}" data-plug="-1" data-active="false" aria-label="${msg.plugs.outletEmpty(slot)}">${glyph}<i class="scene-status-dot" aria-hidden="true"></i></span>`).join('')}</div>
</div>`;

export const observe = bindStatusPanel('.plug-strip', 'strip', ['power'], (card, { power }) => {
  const slots = card.querySelectorAll('[data-slot]');
  return ({ plugInsertion }) => {
    if (!plugInsertion) return;
    const { powered, outlets } = plugInsertion;
    setStatusData(power, 'active', powered);
    setStatusText(power.lastElementChild, powered ? msg.plugs.on : msg.plugs.off);
    slots.forEach((outlet, i) => {
      const kind = outlets[i], active = powered && kind >= 0;
      if (+outlet.dataset.plug === kind && (outlet.dataset.active === 'true') === active) return;
      setStatusData(outlet, 'plug', kind);
      setStatusData(outlet, 'active', active);
      outlet.setAttribute('aria-label', msg.plugs.outlet(i + 1, kind < 0 ? msg.plugs.empty : kind === 0 ? msg.plugs.twoPin : msg.plugs.threePin, active ? msg.plugs.powered : ''));
    });
  };
});
