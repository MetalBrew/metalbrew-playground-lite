// The seed is the only input. All planar dimensions below are in mm.
export const defaultSeed = 1729;
export const seedCount = 1000000;

const radii = {
  journal_1: 58,
  journal_2: 58,
  journal_3: 58,
  stapler: 55,
  earbuds: 40,
  tape: 33,
  flask: 32,
  coffee: 38,
  stamp: 47, // Keep the tall handle clear of the gripper housing.
};

export function scatter(seed) {
  let state = Math.imul(seed, 0x9e3779b1);
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }

  // Start from a feasible packing and perturb it, keeping a finger gap
  // between silhouettes and clearance from the tray and coasters.
  const names = Object.keys(radii);
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  const placed = names.map((name, i) => ({
    name,
    r: radii[name],
    x: 172 + 133 * (i % 3),
    y: -124 + 133 * Math.floor(i / 3),
  }));
  for (let round = 0; round < 64; round++) {
    for (const item of placed) {
      const { r } = item;
      const x = item.x + (random() - 0.5) * 100;
      const y = item.y + (random() - 0.5) * 100;
      if (x < 170 || x - r < 98 || x + r > 499 || y - r < -182 || y + r > 215) continue;
      // Reserve clearance even after both drinks have been put away.
      if (Math.hypot(x - 404, y - 270) < 130 || Math.hypot(x - 160, y - 295) < 130) continue;
      if (placed.some((p) => p !== item && Math.hypot(p.x - x, p.y - y) < p.r + r + 20)) continue;
      item.x = x;
      item.y = y;
    }
  }
  return Object.fromEntries(
    placed.map(({ name, x, y }) => {
      const angle = (random() - 0.5) * 1.45;
      return [name, [x / 1000, y / 1000, angle]];
    }),
  );
}
