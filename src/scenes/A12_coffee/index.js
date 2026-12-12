import { msg } from '../../language.js';
import './panel.css';
import { cupLimit, drinks, instruction, stages } from './drinks.js';

export const intro = `<h1>${msg.coffee.title}</h1>
<p>${msg.coffee.description}</p>
<p>${msg.coffee.hint}</p>`;

export const panel = () => `<section class="scene-status-card coffee-status" aria-label="${msg.coffee.status}">
  <header class="scene-status-row"><strong>${msg.coffee.machine}</strong><span data-coffee-stage role="status">${msg.coffee.placeCup}</span></header>
  <progress data-coffee-progress aria-label="${msg.coffee.progress}" max="1" value="0" hidden></progress>
  <dl>
    <div><dt>${msg.coffee.drink}</dt><dd data-coffee-drink>—</dd></div>
    <div><dt>${msg.coffee.volume}</dt><dd data-coffee-volume>0 mL</dd></div>
    <div><dt>${msg.coffee.spilled}</dt><dd data-coffee-spilled>0 mL</dd></div>
    <div data-coffee-counts><dt>${msg.coffee.totals}</dt><dd data-coffee-count>${msg.coffee.initial(cupLimit)}</dd></div>
  </dl>
  <p data-coffee-note>${msg.coffee.place}</p>
</section>`;
export const demoPanel = panel;

function write(card, key, value) {
  const node = card.querySelector(`[data-coffee-${key}]`);
  if (node.textContent !== value) node.textContent = value;
}

export function observe({ coffee: state }, { detail }) {
  const card = detail.querySelector('.coffee-status');
  if (!state || !card) return;
  const { drink, dose, stage, volume, spilled, progress, made, served, limit } = state;
  if (card.dataset.stage !== stage) card.dataset.stage = stage;
  write(card, 'stage', stages[stage]);
  write(card, 'drink', drink ? `${drinks[drink].label} · ${dose} mL` : '—');
  write(card, 'volume', `${Math.round(volume)} mL`);
  write(card, 'spilled', `${Math.round(spilled)} mL`);
  card.querySelector('[data-coffee-counts]').hidden = made === undefined;
  if (made !== undefined) write(card, 'count', msg.coffee.counts(made, limit, served));
  write(card, 'note', instruction(state));
  const meter = card.querySelector('[data-coffee-progress]');
  meter.hidden = !drink;
  meter.value = progress;
}
