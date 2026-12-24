const activationGap = 0.014;
const fullForceGap = 0.0025;
const fullForceHeightDifference = 0.0008;
const releaseHeightDifference = 0.002;
const contactGap = 0.0006;
const seatingGap = 0.003;
const magnetForce = 32;
const magneticFriction = 2;
const closeAngle = 0.045;
const settleTime = 0.25;

function smoothFalloff(value, full, cutoff) {
  const t = Math.max(0, Math.min(1, (cutoff - value) / (cutoff - full)));
  return t * t * (3 - 2 * t);
}

function setBedFriction(friction, plate, coefficient) {
  for (const pair of plate.bedPairs) {
    friction[pair * 5] = coefficient;
    friction[pair * 5 + 1] = coefficient;
  }
}

function plateWrench(data, pairFriction, plate, bed, dimensions) {
  const { xpos, xmat, xipos, xfrc_applied } = data;
  const i = plate.body * 3,
    r = plate.body * 9,
    f = plate.body * 6;
  xfrc_applied.fill(0, f, f + 6);

  const [cx, cy, cz] = bed.center;
  const [length, width] = dimensions.size;
  const h = -dimensions.thickness / 2;
  const x = xpos[i] + h * xmat[r + 2];
  const y = xpos[i + 1] + h * xmat[r + 5];
  const z = xpos[i + 2] + h * xmat[r + 8];
  const dx = length / 2,
    dy = width / 2;
  const gap = z - cz;
  const spread = dx * Math.abs(xmat[r + 6]) + dy * Math.abs(xmat[r + 7]);
  const near = gap - spread,
    far = gap + spread;
  const offsetX = x - cx,
    offsetY = y - cy;
  const bedX = bed.size[0] / 2,
    bedY = bed.size[1] / 2;
  const normalZ = xmat[r + 8];
  const heightDifference = 2 * spread;
  const facingBed = normalZ > 0 && near >= -seatingGap;
  const supported = Math.abs(offsetX) <= bedX && Math.abs(offsetY) <= bedY;
  const strength =
    facingBed && supported
      ? smoothFalloff(far, fullForceGap, activationGap) *
        smoothFalloff(heightDifference, fullForceHeightDifference, releaseHeightDifference)
      : 0;
  setBedFriction(
    pairFriction,
    plate,
    bed.slidingFriction + strength * (magneticFriction - bed.slidingFriction),
  );
  if (strength) {
    const pull = -magnetForce * strength;
    xfrc_applied[f + 2] = pull;
    xfrc_applied[f + 3] = (y - xipos[i + 1]) * pull;
    xfrc_applied[f + 4] = -(x - xipos[i]) * pull;
  }

  if (!facingBed || heightDifference > seatingGap || near > contactGap || far > seatingGap) return false;
  if (supported) return true;
  const ux = xmat[r],
    uy = xmat[r + 3],
    vx = xmat[r + 1],
    vy = xmat[r + 4];
  return (
    Math.abs(offsetX) < bedX + dx * Math.abs(ux) + dy * Math.abs(vx) &&
    Math.abs(offsetY) < bedY + dx * Math.abs(uy) + dy * Math.abs(vy) &&
    Math.abs(offsetX * uy - offsetY * ux) < dy * normalZ + bedX * Math.abs(uy) + bedY * Math.abs(ux) &&
    Math.abs(offsetX * vy - offsetY * vx) < dx * normalZ + bedX * Math.abs(vy) + bedY * Math.abs(vx)
  );
}

function slotOccupants({ xpos, xmat, qvel }, { slots, spools }) {
  return slots.map(({ center: [x, y, z] }) => {
    const item = spools.find(({ body, dof }) => {
      const i = body * 3;
      return (
        Math.abs(xpos[i] - x) < 0.021 &&
        Math.abs(xpos[i + 1] - y) < 0.013 &&
        Math.abs(xpos[i + 2] - z) < 0.009 &&
        Math.abs(xmat[body * 9 + 4]) > 0.96 &&
        Math.hypot(qvel[dof], qvel[dof + 1], qvel[dof + 2]) < 0.06
      );
    });
    return item ? { color: item.color, fill: item.fill } : null;
  });
}

function spoolReplaced(slots, config) {
  return slots.every((item, index) => {
    const initial = config.slots[index].initialFill;
    if (initial !== null) return item?.fill === (initial === 0 ? 1 : initial);
    return item?.fill !== 0;
  });
}

export function reset(runtime) {
  const {
    data,
    model,
    meta: { printing: config },
  } = runtime;
  const friction = model.pair_friction;
  for (const plate of config.plates) {
    data.xfrc_applied.fill(0, plate.body * 6, plate.body * 6 + 6);
    setBedFriction(friction, plate, config.bed.slidingFriction);
  }
  for (const { dof } of [config.door, config.lid]) data.qfrc_applied[dof] = 0;
  runtime.printing = { plate: null, readyAt: Infinity };
}

export function beforeStep({ data, model, meta: { printing: config }, printing }) {
  const { plate, plates, bed, door, lid } = config;
  const friction = model.pair_friction;
  let seated = null;
  for (const item of plates) {
    if (plateWrench(data, friction, item, bed, plate)) seated = item.name;
  }
  printing.plate = seated;
  for (const { qpos, dof, limit, detent, latchRange } of [door, lid]) {
    const angle = data.qpos[qpos];
    const latch = latchRange
      ? Math.max(0, 1 - (limit - angle) / latchRange) - Math.max(0, 1 - angle / latchRange)
      : Math.tanh((angle - 0.48 * limit) / 0.1);
    data.qfrc_applied[dof] = data.qfrc_bias[dof] + detent * latch;
  }
}

export function afterSteps({ data, meta: { printing: config }, printing }) {
  const doorsClosed = data.qpos[config.door.qpos] < closeAngle && data.qpos[config.lid.qpos] < closeAngle;
  const ready =
    printing.plate === 'blank' && doorsClosed && spoolReplaced(slotOccupants(data, config), config);
  printing.readyAt = ready ? Math.min(printing.readyAt, data.time) : Infinity;
}

export function status({ data, meta: { printing: config }, printing }, result) {
  const slots = slotOccupants(data, config);
  result.printing = {
    plate: printing.plate,
    doorOpen: data.qpos[config.door.qpos] >= closeAngle,
    lidOpen: data.qpos[config.lid.qpos] >= closeAngle,
    slots,
    spoolReplaced: spoolReplaced(slots, config),
    done: data.time - printing.readyAt >= settleTime,
    display: config.display,
    marks: config.marks,
  };
}

export function resetAfter(runtime) {
  beforeStep(runtime);
}

export function transfer(source, target) {
  Object.assign(target.printing, source.printing);
}
