import { msg } from './messages.js';
import { bindStatusPanel, setStatusData, setStatusText } from '@lite/shared/status-panel.js';
import { boilingTemperature } from '@lite/shared/liquid/physics.js';

export const demoIntro = msg.thermos.demo;

export const demoPanel = true;

export const observe = bindStatusPanel(
  '.thermos-status',
  'thermos',
  ['gauge', 'volume', 'temp', 'seal', 'flow', 'power'],
  (_, nodes) =>
    ({ thermos }) => {
      if (!thermos) return;
      const { volume, capacity, temperature } = thermos;
      const transform = `translateY(${-Math.round((70 * volume) / capacity)}px)`;
      if (nodes.gauge.style.transform !== transform) nodes.gauge.style.transform = transform;
      setStatusText(nodes.volume, `${Math.round(volume)} / ${capacity} mL`);
      setStatusText(nodes.temp, volume > 0 ? `${temperature.toFixed(1)} °C` : '—');
      setStatusText(
        nodes.seal,
        thermos.covered
          ? msg.thermos.closed
          : thermos.sealed
            ? msg.thermos.fitted
            : temperature >= boilingTemperature - 0.05
              ? msg.thermos.boiling
              : volume >= capacity
                ? msg.thermos.full
                : msg.thermos.open,
      );
      setStatusData(nodes.flow, 'active', thermos.flow > 0);
      setStatusText(nodes.flow.lastElementChild, thermos.flow > 0 ? msg.thermos.filling : msg.thermos.tapOff);
      setStatusData(nodes.power, 'active', thermos.power);
      setStatusText(
        nodes.power.lastElementChild,
        thermos.power ? (thermos.wet ? msg.thermos.heating : msg.thermos.powered) : msg.thermos.powerOff,
      );
    },
);
