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
  stamp: 47,
};

function generator(seed) {
  let state = Math.imul(seed, 0x9e3779b1);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function shuffle(names, random) {
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  return names;
}

// Keep the separated benchmark and its original seed sequence for trajectory replay.
export function scatter(seed) {
  const random = generator(seed);
  const names = shuffle(Object.keys(radii), random);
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

// Conservative footprints of the collision shapes in build/objects.py, in mm.
const sizes = {
  journal: [96, 64, 32],
  stapler: [102, 39, 52],
  earbuds: [64, 46, 34],
  tape: [65, 65, 34],
  flask: [62, 62, 161],
  coffee: [74, 74, 115],
  stamp: [48, 48, 71],
};

// Signed separation along the four edge normals of two rotated footprints.
function gap(a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const c = Math.abs(a.c * b.c + a.s * b.s);
  const s = Math.abs(a.c * b.s - a.s * b.c);
  return Math.max(
    Math.abs(dx * a.c + dy * a.s) - a.u - c * b.u - s * b.v,
    Math.abs(dy * a.c - dx * a.s) - a.v - s * b.u - c * b.v,
    Math.abs(dx * b.c + dy * b.s) - b.u - c * a.u - s * a.v,
    Math.abs(dy * b.c - dx * b.s) - b.v - s * a.u - c * a.v,
  );
}

function pose({ x, y, yaw, pitch, height, z }) {
  // The free joint is at the base. Rotate about the box centre, then leave
  // a small clearance for gravity to settle the actual collision shapes.
  const c = Math.cos(yaw / 2),
    s = Math.sin(yaw / 2);
  const a = Math.cos(pitch / 2),
    b = Math.sin(pitch / 2);
  const offset = (Math.sin(pitch) * height) / 2;
  return [
    (x - offset * Math.cos(yaw)) / 1000,
    (y - offset * Math.sin(yaw)) / 1000,
    (z - (Math.cos(pitch) * height) / 2) / 1000,
    c * a,
    -s * b,
    c * b,
    s * a,
  ];
}

// Rest one end on the mat and the other on a journal edge. Work in the
// vertical plane along the overhang. The low corner is "run" mm past the
// edge, so the underside clears the entire book, even at a slight skew.
function lean(item, base, random) {
  const { u, halfHeight } = item;
  const yaw = base.yaw + (Math.floor(random() * 4) * Math.PI) / 2 + (random() - 0.5) * 0.32;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const edge = base.u * Math.abs(base.c * c + base.s * s) + base.v * Math.abs(base.c * s - base.s * c);
  const run = u * (1.08 + random() * 0.28);
  const slope = Math.atan2(base.height + 0.3, run);
  const along = edge + run - u * Math.cos(slope) + halfHeight * Math.sin(slope);
  const across = (random() - 0.5) * 36;
  const reverse = random() < 0.5;
  return {
    ...item,
    raised: true,
    x: base.x + along * c - across * s,
    y: base.y + along * s + across * c,
    yaw: reverse ? yaw + Math.PI : yaw,
    c,
    s,
    pitch: item.pitch + (reverse ? -slope : slope),
    u: u * Math.cos(slope) + halfHeight * Math.sin(slope),
    z: u * Math.sin(slope) + halfHeight * Math.cos(slope),
  };
}

function pack(random) {
  const pick = (items) => items[Math.floor(random() * items.length)];
  const books = shuffle(['journal_1', 'journal_2', 'journal_3'], random);
  const drinks = shuffle(['flask', 'coffee'], random);
  const tools = shuffle(['stapler', 'earbuds', 'stamp', 'tape'], random);
  const order = [...books, ...drinks, ...tools];
  const placed = [];
  const centerX = 270 + random() * 80,
    centerY = random() * 90 - 45;

  for (const name of order) {
    const book = name.startsWith('journal');
    const [width, depth, height] = sizes[book ? 'journal' : name];
    const side =
      name === drinks[0] || (name === drinks[1] && random() < 0.8) || (name === 'stamp' && random() < 0.5);
    const pitch = side ? Math.PI / 2 : book && random() < 0.12 ? Math.PI : 0;
    const shape = {
      name,
      book,
      pitch,
      height,
      u: (side ? height : width) / 2,
      v: depth / 2,
      halfHeight: (side ? width : height) / 2,
    };
    const tilt =
      side && drinks.includes(name)
        ? random() < 0.72
        : (name === books[2] || name === 'stapler') && random() < 0.36;
    const stack = book ? name === books[2] && random() < 0.5 : name === tools[0] || random() < 0.44;
    const bases = placed.filter((p) => p.book && !p.raised);
    let best,
      cost = Infinity;
    for (let i = 0; i < 256; i++) {
      // Allow an overhang or a bridge across several books. After a failed
      // stack search, look for free space on the mat instead.
      const overhang = tilt && i < 96;
      const base = overhang || (stack && i < 128) ? pick(bases) : null;
      let item;
      if (overhang) {
        item = lean(shape, base, random);
      } else {
        const yaw = random() * 2 * Math.PI;
        item = {
          ...shape,
          x: base ? base.x + random() * 64 - 32 : 130 + random() * 370,
          y: base ? base.y + random() * 64 - 32 : -180 + random() * 370,
          yaw,
          c: Math.cos(yaw),
          s: Math.sin(yaw),
          raised: !!base,
          z: (base ? base.height + 0.3 : 0) + shape.halfHeight,
        };
      }
      const { x, y, c, s, u, v } = item;
      const rx = Math.abs(c) * u + Math.abs(s) * v;
      const ry = Math.abs(s) * u + Math.abs(c) * v;
      if (x - rx < 130 || x + rx > 500 || y - ry < -180 || y + ry > 190) continue;
      let distance = Infinity;
      for (const other of placed) {
        if (other === base || (!overhang && base && other.book && !other.raised)) continue;
        distance = Math.min(distance, gap(item, other));
      }
      if (distance < 0.5) continue;
      if (base) {
        best = item;
        break;
      }
      const score = Math.hypot(x - centerX, y - centerY) + Math.min(distance, 30) * 3 + random() * 50;
      if (score < cost) {
        cost = score;
        best = item;
      }
    }
    if (!best) return null;
    placed.push(best);
  }
  return Object.fromEntries(placed.map((item) => [item.name, pose(item)]));
}

export function clutter(seed) {
  const random = generator(seed);
  for (let attempt = 0; attempt < 8; attempt++) {
    const layout = pack(random);
    if (layout) return layout;
  }
  // Keep generation bounded even if future object sizes make packing difficult.
  return separated(seed);
}

export function separated(seed) {
  return Object.fromEntries(
    Object.entries(scatter(seed)).map(([name, [x, y, yaw]]) => [
      name,
      [x, y, 0, Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)],
    ]),
  );
}
