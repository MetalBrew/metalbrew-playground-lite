import { msg } from '../../language.js';
import { createContactInspector } from './contact-inspector.js';

export function createSimulationPanel(detail, visual, { period, hold, redraw, toggle, restart, toggleView }) {
  const controls = document.createElement('div');
  controls.innerHTML = `
    <div class="simulation-metrics"><span title="${msg.highFive.forceHint}">${msg.highFive.force} <strong data-contact-reading="contactForce">0.0 N</strong></span><span title="${msg.highFive.fingerHint}">${msg.highFive.fingerForce} <strong data-contact-reading="fingerForce">0.0 N</strong></span></div>
    <div class="button-row">
      <button type="button" data-action="simulation-toggle" class="primary">${msg.highFive.pause}</button>
      <button type="button" data-action="simulation-restart">${msg.highFive.restart}</button>
      ${toggleView ? `<button type="button" data-action="simulation-view" aria-pressed="false">${msg.highFive.closeUp}</button>` : ''}
    </div>`;
  detail.append(controls);
  const inspector = createContactInspector(detail, visual, { period, hold, redraw });
  const toggleButton = controls.querySelector('[data-action="simulation-toggle"]');
  const readings = controls.querySelectorAll('[data-contact-reading]');
  controls.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    event.stopPropagation();
    switch (button.dataset.action) {
      case 'simulation-toggle': toggle(); break;
      case 'simulation-restart': restart(); break;
      case 'simulation-view': {
        const close = toggleView();
        button.toggleAttribute('data-close-view', close);
        button.setAttribute('aria-pressed', String(close));
        button.textContent = close ? msg.highFive.panorama : msg.highFive.closeUp;
        break;
      }
    }
  });

  function update(status, playing) {
    const label = playing ? msg.highFive.pause : msg.highFive.resume;
    if (toggleButton.textContent !== label) toggleButton.textContent = label;
    for (const output of readings) {
      const value = status[output.dataset.contactReading].toFixed(1) + ' N';
      if (output.textContent !== value) output.textContent = value;
    }
    inspector.update(status);
  }

  return { update, dispose() { inspector.dispose(); controls.remove(); } };
}
