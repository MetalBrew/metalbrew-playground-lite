import { indicatorGlow } from '@lite/rendering/indicator-glow.js';

export function initialize() {
  let lamp, indicator;
  return ({ status, reset }, nodes) => {
    const state = status?.plugInsertion;
    if (state && (reset || !lamp)) {
      const next = nodes.geom(state.lamp);
      if (lamp !== next) {
        indicator?.(false);
        lamp = next;
        indicator = indicatorGlow(lamp);
      }
    }
    indicator?.(!!state?.powered);
  };
}
