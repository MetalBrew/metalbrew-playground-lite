import { msg } from '../../language.js';
export const intro = `<h1>${msg.ramps.title}</h1>
<p>${msg.ramps.description}</p>
<p>${msg.ramps.hint}</p>`;

export const panel = ({ button }) => `<div class="observation"><span>${msg.ramps.released}</span><strong data-parcels-fed>${msg.ramps.initial}</strong></div><div class="button-row">${button('objects', msg.parcels.reset)}</div>`;

export function observe({ parcelsFed }, { detail }) {
  const count = detail.querySelector('[data-parcels-fed]');
  if (count && parcelsFed !== undefined) {
    const text = msg.ramps.count(parcelsFed);
    if (count.textContent !== text) count.textContent = text;
  }
}
