import { sceneMessages } from '@lite/locales/index.js';
import { panelCommands } from '@lite/shared/scene-command.js';
import { setStatusText } from '@lite/shared/status-panel.js';

export const sceneCommand = panelCommands({
  start: 'Start or replay the calligraphy and seal sequence (开始或重写). Wait for phase=done before replaying.',
});

const labels = sceneMessages(
  { ready: '开始', writing: '书写中', sealing: '盖章中', done: '再写一次' },
  { ready: 'Start', writing: 'Writing', sealing: 'Stamping', done: 'Write again' },
);

export function observe({ phase }, { detail }) {
  const button = detail.querySelector('[data-command="start"]');
  if (!button || !phase) return;
  button.disabled = phase !== 'ready' && phase !== 'done';
  setStatusText(button, labels[phase]);
}
