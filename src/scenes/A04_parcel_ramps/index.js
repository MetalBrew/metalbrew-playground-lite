import { msg } from '../../locales/index.js';
import { bindStatusPanel, setStatusText } from '../shared/status-panel.js';
export const intro = `<h1>${msg.ramps.title}</h1>
<p>${msg.ramps.description}</p>
<p>${msg.ramps.hint}</p>`;

export const panel = ({ button }) => `<div class="observation"><span>${msg.ramps.released}</span><strong data-parcels-fed>${msg.ramps.initial}</strong></div><div class="button-row">${button('objects', msg.parcels.reset)}</div>`;

export const observe = bindStatusPanel('[data-parcels-fed]', 'parcels', [], count => ({ parcelsFed }) => {
  if (parcelsFed !== undefined) setStatusText(count, msg.ramps.count(parcelsFed));
});
