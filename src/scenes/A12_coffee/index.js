import { msg } from '../../locales/index.js';
import { bindStatusPanel, setStatusData, setStatusText } from '../shared/status-panel.js';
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

export const observe = bindStatusPanel('.coffee-status', 'coffee', ['stage', 'drink', 'volume', 'spilled', 'counts', 'count', 'note', 'progress'], (card, nodes) => ({ coffee }) => {
  if (!coffee) return;
  const { drink, dose, stage, volume, spilled, progress, made, served, limit } = coffee;
  setStatusData(card, 'stage', stage);
  setStatusText(nodes.stage, stages[stage]);
  setStatusText(nodes.drink, drink ? `${drinks[drink].label} · ${dose} mL` : '—');
  setStatusText(nodes.volume, `${Math.round(volume)} mL`);
  setStatusText(nodes.spilled, `${Math.round(spilled)} mL`);
  if (nodes.counts.hidden !== (made === undefined)) nodes.counts.hidden = made === undefined;
  if (made !== undefined) setStatusText(nodes.count, msg.coffee.counts(made, limit, served));
  setStatusText(nodes.note, instruction(coffee));
  if (nodes.progress.hidden !== !drink) nodes.progress.hidden = !drink;
  if (nodes.progress.value !== progress) nodes.progress.value = progress;
});
