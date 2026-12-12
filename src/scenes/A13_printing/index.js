import { msg } from '../../language.js';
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

export function observe({ printing }, { detail }) {
  const card = detail.querySelector('.printing-status');
  if (!card || !printing) return;
  const ready = {
    plate: printing.plate === 'blank',
    spool: printing.spoolReplaced,
    door: !printing.doorOpen,
    lid: !printing.lidOpen,
  };
  for (const [key, active] of Object.entries(ready)) {
    const row = card.querySelector(`[data-printing-${key}]`);
    if (row.dataset.active !== String(active)) row.dataset.active = String(active);
  }
  const result = card.querySelector('[data-printing-result]');
  const label = printing.done ? msg.printer.complete : msg.printer.ready;
  if (result.textContent !== label) result.textContent = label;
}
