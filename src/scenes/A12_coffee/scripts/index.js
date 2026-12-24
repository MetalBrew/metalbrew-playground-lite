import { msg } from './messages.js';
import { bindStatusPanel, setStatusData, setStatusText } from '@lite/shared/status-panel.js';
import { cupLimit, drinks, instruction, stages } from './drinks.js';

export const demoPanel = true;

export const observe = bindStatusPanel(
  '.coffee-status',
  'coffee',
  ['stage', 'drink', 'volume', 'spilled', 'counts', 'count', 'note', 'progress'],
  (card, nodes) =>
    ({ coffee }) => {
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
    },
);
