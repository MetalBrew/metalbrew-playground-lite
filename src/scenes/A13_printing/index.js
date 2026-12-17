import { msg } from '../../locales/index.js';
import { bindStatusPanel, setStatusData, setStatusText } from '../shared/status-panel.js';
import './panel.css';

export const intro = `<h1>${msg.printer.title}</h1>
<p>${msg.printer.door}</p>
<p>${msg.printer.spool}</p>`;

export const panel = () => `<section class="scene-status-card printing-status" aria-label="${msg.printer.progress}">
  <div class="scene-status-row"><strong>${msg.printer.changeover}</strong><span data-printing-result role="status">${msg.printer.ready}</span></div>
  <ul>
    <li class="scene-status-row" data-printing-plate><span>${msg.printer.plate}</span><i class="scene-status-dot" aria-hidden="true"></i></li>
    <li class="scene-status-row" data-printing-spool><span>${msg.printer.replaced}</span><i class="scene-status-dot" aria-hidden="true"></i></li>
    <li class="scene-status-row" data-printing-door><span>${msg.printer.doorClosed}</span><i class="scene-status-dot" aria-hidden="true"></i></li>
    <li class="scene-status-row" data-printing-lid><span>${msg.printer.lidClosed}</span><i class="scene-status-dot" aria-hidden="true"></i></li>
  </ul>
</section>`;

export const demoPanel = panel;

export const observe = bindStatusPanel('.printing-status', 'printing', ['plate', 'spool', 'door', 'lid', 'result'], (_, nodes) => ({ printing }) => {
  if (!printing) return;
  setStatusData(nodes.plate, 'active', printing.plate === 'blank');
  setStatusData(nodes.spool, 'active', printing.spoolReplaced);
  setStatusData(nodes.door, 'active', !printing.doorOpen);
  setStatusData(nodes.lid, 'active', !printing.lidOpen);
  setStatusText(nodes.result, printing.done ? msg.printer.complete : msg.printer.ready);
});
