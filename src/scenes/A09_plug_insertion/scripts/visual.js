import { indicatorGlow } from '@lite/rendering/indicator-glow.js';

export function initialize(scene) {
  let indicator;
  return ({ status }, nodes) => {
    if (!status?.plugInsertion) {
      indicator?.(false);
      return;
    }
    indicator ??= indicatorGlow(nodes.geom(status.plugInsertion.lamp));
    indicator(status.plugInsertion.powered);
  };
}
