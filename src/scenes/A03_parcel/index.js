export { default as intro, demoIntro } from './intro.js';

export const panel = ({ button, icon }) => `<div class="button-row">${button('belt', '暂停传送带')}${button('objects', '重置包裹')}</div><label class="field">传送带速度 <output id="belt-value">0.06 m/s</output><input id="belt-speed" type="range" min="0.01" max="0.2" step="0.01" value="0.06"></label><div class="observation"><span>手动操作</span><strong>纸箱 + 柔性快递袋</strong></div>`;

export function observe(status, { root, detail, state }) {
    if (status.belt !== undefined) {
      state.belt = status.belt;
      state.beltSpeed = status.beltSpeed;
      detail.querySelector('[data-action="belt"]').textContent = state.belt ? '暂停传送带' : '启动传送带';
      const speed = detail.querySelector('#belt-speed');
      if (document.activeElement !== speed) speed.value = state.beltSpeed;
      detail.querySelector('#belt-value').textContent = `${state.beltSpeed.toFixed(2)} m/s`;
    }
}

export function action(action, el, { state, command }) {
    if (action === 'belt') { state.belt = !state.belt; el.textContent = state.belt ? '暂停传送带' : '启动传送带'; command('belt', { value: state.belt }); return true; }
}

export function input(target, { state, root, command }) {
    if (target.id === 'belt-speed') { state.beltSpeed = Number(target.value); root.querySelector('#belt-value').textContent = `${state.beltSpeed.toFixed(2)} m/s`; command('belt', { value: state.belt, speed: state.beltSpeed }); }
}
