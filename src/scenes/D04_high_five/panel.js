import { createContactInspector } from './contact-inspector.js';

export function createSimulationPanel(detail, visual, { period, hold, redraw, toggle, restart, toggleView }) {
  const controls = document.createElement('div');
  controls.innerHTML = `
    <div class="simulation-metrics"><span title="本轮击掌中两只相接的手之间的法向力">击掌接触力 <strong data-contact-reading="contactForce">0.0 N</strong></span><span title="手部接触力中由手指承担的部分">其中指部 <strong data-contact-reading="fingerForce">0.0 N</strong></span></div>
    <div class="button-row">
      <button type="button" data-action="simulation-toggle" class="primary">暂停仿真</button>
      <button type="button" data-action="simulation-restart">重新开始</button>
      ${toggleView ? '<button type="button" data-action="simulation-view" aria-pressed="false">手部特写</button>' : ''}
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
        button.textContent = close ? '返回全景' : '手部特写';
        break;
      }
    }
  });

  function update(status, playing) {
    const label = playing ? '暂停仿真' : '继续仿真';
    if (toggleButton.textContent !== label) toggleButton.textContent = label;
    for (const output of readings) {
      const value = status[output.dataset.contactReading].toFixed(1) + ' N';
      if (output.textContent !== value) output.textContent = value;
    }
    inspector.update(status);
  }

  return { update, dispose() { inspector.dispose(); controls.remove(); } };
}
