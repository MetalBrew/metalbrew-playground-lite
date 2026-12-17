import { msg } from '../../locales/index.js';
export { default as intro, demoIntro } from './intro.js';

export const panel = ({ button, icon }) => `<div class="button-row">${button('objects', msg.tabletop.reset)}${button('open-hands', msg.tabletop.openHands)}</div>`;
