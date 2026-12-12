import { msg } from '../../language.js';
import './panel.css';
import { productImage, productName } from './products.js';

export const intro = `<h1>${msg.market.title}</h1>
<p>${msg.market.description}</p>
<h2>${msg.common.tryIt}</h2>
<ul><li>${msg.market.lift}</li><li>${msg.market.scan}</li><li>${msg.market.count}</li></ul>`;

export const panel = () => `<section class="scene-status-card picking-order" aria-label="${msg.market.list}">
  <header class="scene-status-row"><strong data-picking-number>${msg.market.order}</strong><span data-picking-state role="status">${msg.market.waiting}</span></header>
  <ul data-picking-lines></ul>
  <div class="picking-order-note" data-picking-note aria-live="polite"></div>
  <div class="scene-status-row picking-order-scanner"><span data-active="false"><i class="scene-status-dot" aria-hidden="true"></i><span data-picking-scanner>${msg.market.pickScanner}</span></span><span data-picking-last></span></div>
</section>`;

export const demoPanel = panel;

const stateNames = { pending: msg.market.picking, complete: msg.market.complete, failed: msg.market.failed };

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
    setText(card.querySelector('[data-picking-number]'), msg.market.orderNumber(number));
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
    setText(row.querySelector('[data-picking-counts]'), msg.market.progress(scanned, packed));
  });
  const note = result === 'failed'
    ? msg.market.reason(productName(last.sku), issue === 'wrong' ? msg.market.wrong : msg.market.excess)
    : result === 'complete' ? msg.market.filled : unscanned ? msg.market.unscanned(unscanned) : '';
  setText(card.querySelector('[data-picking-note]'), note);
  const scanner = card.querySelector('[data-picking-scanner]');
  if (scanner.parentElement.dataset.active !== String(active)) scanner.parentElement.dataset.active = String(active);
  setText(scanner, active ? msg.market.scannerOn : msg.market.pickScanner);
  setText(card.querySelector('[data-picking-last]'), last ? msg.market.lastScan(last.serial) : '');
}
