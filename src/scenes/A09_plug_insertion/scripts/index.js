import { msg } from './messages.js';
import { bindStatusPanel, setStatusData, setStatusText } from '@lite/shared/status-panel.js';

export const observe = bindStatusPanel('.plug-strip', 'strip', ['power'], (card, { power }) => {
  const slots = card.querySelectorAll('[data-slot]');
  return ({ plugInsertion }) => {
    if (!plugInsertion) return;
    const { powered, outlets } = plugInsertion;
    setStatusData(power, 'active', powered);
    setStatusText(power.lastElementChild, powered ? msg.plugs.on : msg.plugs.off);
    slots.forEach((outlet, i) => {
      const kind = outlets[i],
        active = powered && kind >= 0;
      if (+outlet.dataset.plug === kind && (outlet.dataset.active === 'true') === active) return;
      setStatusData(outlet, 'plug', kind);
      setStatusData(outlet, 'active', active);
      outlet.setAttribute(
        'aria-label',
        msg.plugs.outlet(
          i + 1,
          kind < 0 ? msg.plugs.empty : kind === 0 ? msg.plugs.twoPin : msg.plugs.threePin,
          active ? msg.plugs.powered : '',
        ),
      );
    });
  };
});
