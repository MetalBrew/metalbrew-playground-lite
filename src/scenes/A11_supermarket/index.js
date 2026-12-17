import { msg } from '../../locales/index.js';
import { bindStatusPanel, setStatusData, setStatusText } from '../shared/status-panel.js';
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

export const observe = bindStatusPanel('.picking-order', 'picking', ['number', 'state', 'lines', 'note', 'scanner', 'last'], (card, nodes) => {
  let counts = [];
  return ({ supermarket }) => {
    if (!supermarket) return;
    const { number, result, lines, active, last, issue, unscanned } = supermarket;
    if (card.dataset.order !== String(number)) {
      setStatusData(card, 'order', number);
      nodes.lines.innerHTML = lines.map(({ sku, quantity }) => `<li>
        <span class="picking-order-image"><img src="${productImage(sku)}" alt=""></span>
        <div><strong>${productName(sku)}</strong><small data-picking-counts></small></div>
        <span class="picking-order-quantity">×${quantity}</span>
      </li>`).join('');
      counts = [...nodes.lines.querySelectorAll('[data-picking-counts]')];
    }
    setStatusText(nodes.number, msg.market.orderNumber(number));
    setStatusData(card, 'result', result);
    setStatusText(nodes.state, result === 'pending' ? msg.market.picking : result === 'complete' ? msg.market.complete : msg.market.failed);
    lines.forEach(({ scanned, packed, quantity }, index) => {
      setStatusData(nodes.lines.children[index], 'done', packed === quantity);
      setStatusText(counts[index], msg.market.progress(scanned, packed));
    });
    const note = result === 'failed'
      ? msg.market.reason(productName(last.sku), issue === 'wrong' ? msg.market.wrong : msg.market.excess)
      : result === 'complete' ? msg.market.filled : unscanned ? msg.market.unscanned(unscanned) : '';
    setStatusText(nodes.note, note);
    setStatusData(nodes.scanner.parentElement, 'active', active);
    setStatusText(nodes.scanner, active ? msg.market.scannerOn : msg.market.pickScanner);
    setStatusText(nodes.last, last ? msg.market.lastScan(last.serial) : '');
  };
});
