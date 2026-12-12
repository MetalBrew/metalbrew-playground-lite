import { msg } from '../../language.js';
import './panel.css';
import { boilingTemperature } from '../../liquid/physics.js';

export const intro = `<h1>${msg.thermos.title}</h1>
<p>${msg.thermos.description}</p>
<p>${msg.thermos.hint}</p>
<h2>${msg.common.tryIt}</h2>
<ul><li>${msg.thermos.unscrew}</li><li>${msg.thermos.fill}</li><li>${msg.thermos.heat}</li></ul>`;

export const demoIntro = msg.thermos.demo;

export const panel = ({ id = 'scene' } = {}) => `<div class="scene-status-card thermos-status">
  <div class="scene-status-row thermos-status-header"><strong>${msg.thermos.bottle}</strong><span data-thermos-seal>${msg.thermos.closed}</span></div>
  <div class="thermos-status-content">
    <svg viewBox="0 0 52 84" aria-hidden="true">
      <defs><clipPath id="thermos-water-clip-${id}"><path d="M20 10h12v9c0 3 2 5 5 8s5 6 5 11v35a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6V38c0-5 2-8 5-11s5-5 5-8Z"/></clipPath></defs>
      <path d="M20 10h12v9c0 3 2 5 5 8s5 6 5 11v35a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6V38c0-5 2-8 5-11s5-5 5-8Z" class="thermos-vessel"/>
      <g clip-path="url(#thermos-water-clip-${id})"><rect x="9" y="80" width="34" height="71" class="thermos-water" data-thermos-gauge/></g>
      <path d="M19 10h14M33 37h5m-5 11h5m-5 11h5m-5 11h5" class="thermos-vessel-marks"/>
    </svg>
    <dl><div><dt>${msg.thermos.volume}</dt><dd data-thermos-volume>0 / 580 mL</dd></div><div><dt>${msg.thermos.temperature}</dt><dd data-thermos-temp>—</dd></div></dl>
  </div>
  <div class="scene-status-row thermos-status-footer">
    <span data-thermos-flow data-active="false"><i class="scene-status-dot" aria-hidden="true"></i><span>${msg.thermos.tapOff}</span></span>
    <span data-thermos-power data-active="false"><i class="scene-status-dot" aria-hidden="true"></i><span>${msg.thermos.powerOff}</span></span>
  </div>
</div>`;
export const demoPanel = panel;

function setText(node, value) {
  if (node && node.textContent !== value) node.textContent = value;
}

export function observe(status, { detail }) {
  const state = status.thermos;
  const card = detail.querySelector('.thermos-status');
  if (!state || !card) return;
  const { volume, capacity, temperature } = state;
  const gauge = card.querySelector('[data-thermos-gauge]');
  gauge.style.transform = `translateY(${-Math.round(70 * volume / capacity)}px)`;
  setText(card.querySelector('[data-thermos-volume]'), `${Math.round(volume)} / ${capacity} mL`);
  setText(card.querySelector('[data-thermos-temp]'), volume > 0 ? `${temperature.toFixed(1)} °C` : '—');
  setText(card.querySelector('[data-thermos-seal]'), state.covered ? msg.thermos.closed : state.sealed ? msg.thermos.fitted : temperature >= boilingTemperature - .05 ? msg.thermos.boiling : volume >= capacity ? msg.thermos.full : msg.thermos.open);
  const flow = card.querySelector('[data-thermos-flow]');
  flow.dataset.active = String(state.flow > 0);
  setText(flow.lastElementChild, state.flow > 0 ? msg.thermos.filling : msg.thermos.tapOff);
  const power = card.querySelector('[data-thermos-power]');
  power.dataset.active = String(state.power);
  setText(power.lastElementChild, state.power ? state.wet ? msg.thermos.heating : msg.thermos.powered : msg.thermos.powerOff);
}
