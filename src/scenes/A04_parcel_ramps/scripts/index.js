import { msg } from './messages.js';
import { bindStatusPanel, setStatusText } from '@lite/shared/status-panel.js';

export const observe = bindStatusPanel('[data-parcels-fed]', 'parcels', [], (count) => ({ parcelsFed }) => {
  if (parcelsFed !== undefined) setStatusText(count, msg.ramps.count(parcelsFed));
});
