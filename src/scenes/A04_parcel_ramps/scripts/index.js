import { msg } from './messages.js';
import { panelCommands } from '@lite/shared/scene-command.js';
import { bindStatusPanel, setStatusText } from '@lite/shared/status-panel.js';

export const sceneCommand = panelCommands({
  objects: 'Reset parcels (重置包裹) and restart the feed. Returns parcelsFed',
});

export const observe = bindStatusPanel('[data-parcels-fed]', 'parcels', [], (count) => ({ parcelsFed }) => {
  if (parcelsFed !== undefined) setStatusText(count, msg.ramps.count(parcelsFed));
});
