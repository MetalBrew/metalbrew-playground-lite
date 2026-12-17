import { indicatorGlow } from '../../rendering/indicator-glow.js';

export function initialize(scene) {
  let indicator;
  return ({ status }) => {
    if (!status?.plugInsertion) { indicator?.(false); return; }
    indicator ??= indicatorGlow(scene.getObjectByName(`geom_${status.plugInsertion.lamp}`));
    indicator(status.plugInsertion.powered);
  };
}
