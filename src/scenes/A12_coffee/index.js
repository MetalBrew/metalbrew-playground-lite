import './panel.css';
import { cupLimit, drinks, instruction, stages } from './drinks.js';

export const intro = `<h1>自助咖啡机</h1>
<p>从杯架取下一个陶瓷杯，放在出液口正下方。用夹爪按下浓缩、长萃或美式按钮，等屏幕提示可以取杯，再把咖啡送到旁边的出餐托盘。</p>
<p>夹住挂钩下方露出的杯把，轻提后朝机器人方向移出。转移饮品时保持杯口朝上，缓慢起停。取走成品杯后可以放入下一只空杯，每轮最多制作三杯。</p>`;

export const panel = () => `<section class="scene-status-card coffee-status" aria-label="咖啡机状态">
  <header class="scene-status-row"><strong>咖啡机</strong><span data-coffee-stage role="status">放入陶瓷杯</span></header>
  <progress data-coffee-progress aria-label="制作进度" max="1" value="0" hidden></progress>
  <dl>
    <div><dt>饮品</dt><dd data-coffee-drink>—</dd></div>
    <div><dt>杯中</dt><dd data-coffee-volume>0 mL</dd></div>
    <div><dt>溢洒</dt><dd data-coffee-spilled>0 mL</dd></div>
    <div data-coffee-counts><dt>制作 / 出餐</dt><dd data-coffee-count>0 / ${cupLimit} 杯 · 0 杯</dd></div>
  </dl>
  <p data-coffee-note>取一个杯子，放在出液口下方。</p>
</section>`;
export const demoPanel = panel;

function write(card, key, value) {
  const node = card.querySelector(`[data-coffee-${key}]`);
  if (node.textContent !== value) node.textContent = value;
}

export function observe({ coffee: state }, { detail }) {
  const card = detail.querySelector('.coffee-status');
  if (!state || !card) return;
  const { drink, dose, stage, volume, spilled, progress, made, served, limit } = state;
  if (card.dataset.stage !== stage) card.dataset.stage = stage;
  write(card, 'stage', stages[stage]);
  write(card, 'drink', drink ? `${drinks[drink].label} · ${dose} mL` : '—');
  write(card, 'volume', `${Math.round(volume)} mL`);
  write(card, 'spilled', `${Math.round(spilled)} mL`);
  card.querySelector('[data-coffee-counts]').hidden = made === undefined;
  if (made !== undefined) write(card, 'count', `${made} / ${limit} 杯 · ${served} 杯`);
  write(card, 'note', instruction(state));
  const meter = card.querySelector('[data-coffee-progress]');
  meter.hidden = !drink;
  meter.value = progress;
}
