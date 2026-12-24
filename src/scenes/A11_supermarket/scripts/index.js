import { msg } from './messages.js';
import { bindStatusPanel, setStatusData, setStatusText } from '@lite/shared/status-panel.js';
import { productImage, productName } from './products.js';

export const demoPanel = true;

export const observe = bindStatusPanel(
  '.picking-order',
  'picking',
  ['number', 'state', 'lines', 'note', 'scanner', 'last'],
  (card, nodes) => {
    let counts = [];
    return ({ supermarket }) => {
      if (!supermarket) return;
      const { number, result, lines, active, last, issue, unscanned } = supermarket;
      if (card.dataset.order !== String(number)) {
        setStatusData(card, 'order', number);
        nodes.lines.innerHTML = lines
          .map(
            ({ sku, quantity }) => `<li>
        <span class="picking-order-image"><img src="${productImage(sku)}" alt=""></span>
        <div><strong>${productName(sku)}</strong><small data-picking-counts></small></div>
        <span class="picking-order-quantity">×${quantity}</span>
      </li>`,
          )
          .join('');
        counts = [...nodes.lines.querySelectorAll('[data-picking-counts]')];
      }
      setStatusText(nodes.number, msg.market.orderNumber(number));
      setStatusData(card, 'result', result);
      setStatusText(
        nodes.state,
        result === 'pending'
          ? msg.market.picking
          : result === 'complete'
            ? msg.market.complete
            : msg.market.failed,
      );
      lines.forEach(({ scanned, packed, quantity }, index) => {
        setStatusData(nodes.lines.children[index], 'done', packed === quantity);
        setStatusText(counts[index], msg.market.progress(scanned, packed));
      });
      const note =
        result === 'failed'
          ? msg.market.reason(productName(last.sku), issue === 'wrong' ? msg.market.wrong : msg.market.excess)
          : result === 'complete'
            ? msg.market.filled
            : unscanned
              ? msg.market.unscanned(unscanned)
              : '';
      setStatusText(nodes.note, note);
      setStatusData(nodes.scanner.parentElement, 'active', active);
      setStatusText(nodes.scanner, active ? msg.market.scannerOn : msg.market.pickScanner);
      setStatusText(nodes.last, last ? msg.market.lastScan(last.serial) : '');
    };
  },
);
