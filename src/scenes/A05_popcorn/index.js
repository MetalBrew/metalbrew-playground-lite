import { msg } from '../../locales/index.js';
import { bindStatusPanel, setStatusText } from '../shared/status-panel.js';
export { default as intro, demoIntro } from './intro.js';

export const panel = ({ button }) => `<div class="button-row">${button('grains', msg.popcorn.reset)}${button('reset-motion', msg.popcorn.resetMotion)}</div><div class="observation fill-counter"><div><strong>${msg.popcorn.collected}</strong><span id="fill-message" data-fill-message>${msg.popcorn.goal}</span></div><div><b id="filled" data-fill-count>0</b><span>/10</span></div></div>`;

export const observe = bindStatusPanel('.fill-counter', 'fill', ['count', 'message'], (_, { count, message }) => ({ filled }) => {
  if (filled === undefined) return;
  const done = filled >= 10;
  setStatusText(count, String(filled));
  setStatusText(message, done ? msg.popcorn.done : msg.popcorn.goal);
  message.classList.toggle('complete', done);
});
