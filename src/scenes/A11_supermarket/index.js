import './panel.css';
import { productImage, productName } from './products.js';

export const intro = `<h1>超市订单配货</h1>
<p>桌面的订单屏列出了本次要配的商品。用双臂从货架取货，把激光对准商品的条码标签，再把商品放进购物篮。每件商品有独立条码。</p>
<h2>可以试试</h2>
<ul><li>用一只夹爪握住扫码枪的手柄，从底座竖直提起，激光会自动开启。</li><li>用另一只夹爪把商品提离货架，让激光照到条码标签，确认右侧面板已登记扫码。</li><li>商品在篮内放稳后计入配货。扫到订单以外的商品或超量时，可以重置场景领取新订单。</li></ul>`;

export const panel = () => `<section class="scene-status-card picking-order" aria-label="配货订单">
  <header class="scene-status-row"><strong data-picking-number>订单</strong><span data-picking-state role="status">等待订单</span></header>
  <ul data-picking-lines></ul>
  <div class="picking-order-note" data-picking-note aria-live="polite"></div>
  <div class="scene-status-row picking-order-scanner"><span data-active="false"><i class="scene-status-dot" aria-hidden="true"></i><span data-picking-scanner>扫码枪待拿起</span></span><span data-picking-last></span></div>
</section>`;

export const demoPanel = panel;

const stateNames = { pending: '配货中', complete: '配货完成', failed: '配货失败' };

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

export function observe(status, { detail }) {
  const order = status.supermarket;
  const card = detail.querySelector('.picking-order');
  if (!order || !card) return;
  const { number, result, lines, active, last, issue, unscanned } = order;
  const list = card.querySelector('[data-picking-lines]');
  if (card.dataset.order !== String(number)) {
    card.dataset.order = number;
    setText(card.querySelector('[data-picking-number]'), `订单 No.${number}`);
    list.innerHTML = lines.map(({ sku, quantity }) => `<li>
      <span class="picking-order-image"><img src="${productImage(sku)}" alt=""></span>
      <div><strong>${productName(sku)}</strong><small data-picking-counts></small></div>
      <span class="picking-order-quantity">×${quantity}</span>
    </li>`).join('');
  }
  if (card.dataset.result !== result) card.dataset.result = result;
  setText(card.querySelector('[data-picking-state]'), stateNames[result]);
  lines.forEach(({ scanned, packed, quantity }, index) => {
    const row = list.children[index];
    const done = String(packed === quantity);
    if (row.dataset.done !== done) row.dataset.done = done;
    setText(row.querySelector('[data-picking-counts]'), `已扫码 ${scanned} · 已入篮 ${packed}`);
  });
  const note = result === 'failed'
    ? `${productName(last.sku)}${issue === 'wrong' ? '不在当前订单中' : '的扫码数量已超出订单'}。重置场景可领取新订单。`
    : result === 'complete' ? '订单商品已全部入篮。' : unscanned ? `篮中有 ${unscanned} 件未扫码商品，请取出后扫码。` : '';
  setText(card.querySelector('[data-picking-note]'), note);
  const scanner = card.querySelector('[data-picking-scanner]');
  if (scanner.parentElement.dataset.active !== String(active)) scanner.parentElement.dataset.active = String(active);
  setText(scanner, active ? '扫码枪已开启' : '扫码枪待拿起');
  setText(card.querySelector('[data-picking-last]'), last ? `最近读码 ${last.serial}` : '');
}
