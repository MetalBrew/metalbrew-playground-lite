export { default as intro, demoIntro } from './intro.js';

const puzzleShapes = [[0, '圆形', '●'], [4, '椭圆形', '⬭'], [2, '正方形', '■'], [3, '长方形', '▬'], [1, '三角形', '▲']];

export const panel = ({ button, icon }) => `<div class="button-row puzzle-actions">${button('objects', '随机摆放拼板')}${button('reset-motion', '重置动作')}</div><div class="observation shape-status"><div id="pieces" class="pieces" aria-label="拼板状态" aria-live="polite">${puzzleShapes.map(([id, name, symbol]) => `<span data-piece="${id}"><span class="piece-label"><span class="piece-symbol" aria-hidden="true">${symbol}</span>${name}</span><small><span class="piece-state">盘外</span><span class="piece-check" hidden>${icon('check', 16)}</span></small></span>`).join('')}</div></div><div class="wrist-cameras"><figure><canvas id="camera-left" width="320" height="240"></canvas><figcaption>左手腕相机</figcaption></figure><figure><canvas id="camera-right" width="320" height="240"></canvas><figcaption>右手腕相机</figcaption></figure></div>`;

export function observe(status, { root, detail, state }) {
    if (status.pieces) root.querySelectorAll('#pieces [data-piece]').forEach((row) => { const value = status.pieces[Number(row.dataset.piece)], done = value === '已归位'; row.querySelector('.piece-state').textContent = done ? '已完成' : value; row.querySelector('small').classList.toggle('complete', done); row.querySelector('.piece-check').hidden = !done; });
}
