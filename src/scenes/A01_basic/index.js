export { default as intro, demoIntro } from './intro.js';

export const panel = ({ button, icon }) => `<div class="button-row">${button('objects', '重置物体')}${button('open-hands', '张开双手')}</div>`;
