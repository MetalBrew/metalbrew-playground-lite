export const fixtureGroups = [['coffee_machine', 'coffee_nozzle']];

// The machine reacts to physical button travel and a cup under the nozzle.
export function reset(runtime) {
  runtime.brew = { start: null, served: null, ml: 0 };
}
export const checkpoint = (runtime) => ({ ...runtime.brew });
export function restore(runtime, state) { runtime.brew = state; }

export function step({ brew, meta, data }) {
  const cup = meta.objects[0], pos = data.xpos, fixtures = data.mocap_pos;
  const aligned = Math.hypot(pos[3*cup] - fixtures[9], pos[3*cup+1] - fixtures[10]) < .022
    && Math.abs(pos[3*cup+2] - .7716) < .009 && data.xmat[9*cup+8] > .97;
  if (brew.start == null && aligned && data.qpos[23] >= .0045 * .65) brew.start = data.time;
  if (brew.start != null && brew.ml < 45) {
    if (!aligned) brew.start = null;
    else brew.ml = Math.min(45, Math.max(0, data.time - brew.start - .95) * 29.6);
  }
  // A simulated customer drinks only after the cup rests on the delivery tray.
  const delivered = brew.ml > 0 && Math.hypot(pos[3*cup] - fixtures[15], pos[3*cup+1] - fixtures[16]) < .035
    && Math.abs(pos[3*cup+2] - fixtures[17]) < .003 && data.xmat[9*cup+8] > .97;
  brew.served = delivered ? (brew.served ?? data.time) : null;
  if (delivered && data.time - brew.served >= .6) {
    brew.start = brew.served = null;
    brew.ml = 0;
  }
  const force = -.00981 * brew.ml;
  const dx = pos[3*cup] - data.xipos[3*cup] + .02 * data.xmat[9*cup+2];
  const dy = pos[3*cup+1] - data.xipos[3*cup+1] + .02 * data.xmat[9*cup+5];
  data.xfrc_applied.set([force, dy * force, -dx * force], 6*cup+2);
}

export function status({ brew, meta, data }, state) {
  state.drink = {
    cup: meta.objects[0], ml: brew.ml,
    pouring: brew.start != null && brew.ml > 0 && brew.ml < 45,
    outlet: Array.from(data.mocap_pos.slice(9, 12)),
  };
}
