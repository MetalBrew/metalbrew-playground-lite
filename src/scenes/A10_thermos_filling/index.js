import './panel.css';
import { boilingTemperature } from '../../liquid/physics.js';

export const intro = `<h1>保温瓶灌装</h1>
<p>从打开保温瓶到灌水、加热，再把瓶盖装回去，这个场景把多种日常操作接成了一项完整的任务。机器人要转动瓶盖、拿放漏斗，还要一手把软管对准瓶口，另一手操作水龙头。</p>
<p>水量和水温会显示在场景面板上。留意什么时候该关水、什么时候该给加热棒断电。这里要协调的不只是两只夹爪的动作，还有每一步该在什么时候开始和结束。</p>
<h2>可以试试</h2>
<ul><li>逆时针拧松外盖和内塞，逐个取下，再把漏斗放稳。</li><li>对准漏斗后再开水，观察水量，在水溢出前关闭龙头。</li><li>移开漏斗，把加热棒插进水里再通电。达到沸点后断电，取出加热棒，最后旋回内塞和外盖。</li></ul>`;

export const demoIntro = '留意双臂怎样轮流拧盖、放漏斗和扶水管。灌水时可以看着面板里的水量，放入加热棒后再跟着水温变化，看操作者何时关水和断电。';

export const panel = ({ id = 'scene' } = {}) => `<div class="scene-status-card thermos-status">
  <div class="scene-status-row thermos-status-header"><strong>保温瓶</strong><span data-thermos-seal>外盖已盖合</span></div>
  <div class="thermos-status-content">
    <svg viewBox="0 0 52 84" aria-hidden="true">
      <defs><clipPath id="thermos-water-clip-${id}"><path d="M20 10h12v9c0 3 2 5 5 8s5 6 5 11v35a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6V38c0-5 2-8 5-11s5-5 5-8Z"/></clipPath></defs>
      <path d="M20 10h12v9c0 3 2 5 5 8s5 6 5 11v35a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6V38c0-5 2-8 5-11s5-5 5-8Z" class="thermos-vessel"/>
      <g clip-path="url(#thermos-water-clip-${id})"><rect x="9" y="80" width="34" height="71" class="thermos-water" data-thermos-gauge/></g>
      <path d="M19 10h14M33 37h5m-5 11h5m-5 11h5m-5 11h5" class="thermos-vessel-marks"/>
    </svg>
    <dl><div><dt>水量</dt><dd data-thermos-volume>0 / 580 mL</dd></div><div><dt>水温</dt><dd data-thermos-temp>—</dd></div></dl>
  </div>
  <div class="scene-status-row thermos-status-footer">
    <span data-thermos-flow data-active="false"><i class="scene-status-dot" aria-hidden="true"></i><span>已关水</span></span>
    <span data-thermos-power data-active="false"><i class="scene-status-dot" aria-hidden="true"></i><span>已断电</span></span>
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
  setText(card.querySelector('[data-thermos-seal]'), state.covered ? '外盖已盖合' : state.sealed ? '内塞已旋入' : temperature >= boilingTemperature - .05 ? '水已达沸点' : volume >= capacity ? '已满' : '瓶口开放');
  const flow = card.querySelector('[data-thermos-flow]');
  flow.dataset.active = String(state.flow > 0);
  setText(flow.lastElementChild, state.flow > 0 ? '正在出水' : '已关水');
  const power = card.querySelector('[data-thermos-power]');
  power.dataset.active = String(state.power);
  setText(power.lastElementChild, state.power ? state.wet ? '正在加热' : '已通电' : '已断电');
}
