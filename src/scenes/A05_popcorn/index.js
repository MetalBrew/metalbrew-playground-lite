export { default as intro, demoIntro } from './intro.js';

export const panel = ({ button, icon }) => `<div class="button-row">${button('grains', '重置爆米花')}${button('reset-motion', '重置动作')}</div><div class="observation fill-counter"><div><strong>装入的爆米花数量</strong><span id="fill-message">将爆米花装入纸盒</span></div><div><b id="filled">0</b><span>/10</span></div></div>`;

export function observe(status, { root, detail, state }) {
    const filled = root.querySelector('#filled');
    if (filled) { filled.textContent = status.filled; const done = status.filled >= 10; const message = root.querySelector('#fill-message'); message.textContent = done ? '已完成！' : '将爆米花装入纸盒'; message.classList.toggle('complete', done); }
}
