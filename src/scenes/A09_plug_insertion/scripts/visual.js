export function initialize({ visual }) {
  let lamp, powered;
  return ({ status, reset }) => {
    const state = status?.plugInsertion;
    if (!reset && state?.lamp === lamp && state?.powered === powered) return;
    if (lamp != null && lamp !== state?.lamp) visual.indicator(lamp, false);
    lamp = state?.lamp;
    powered = state?.powered;
    if (lamp != null) visual.indicator(lamp, powered);
  };
}
