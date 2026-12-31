import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { motion } from '../../ui/lite-motion.js';

// World coordinates in metres, +X towards visitors, +Z up. Batch repeated parts by finish.
export function buildSet(root, crown, style) {
  const group = new T.Group(),
    accessory = new T.Group();
  root.add(group);
  crown?.add(accessory);
  const materials = new Map(),
    batches = new Map(),
    geometries = new Set(),
    maps = new Set();
  const cube = new T.BoxGeometry(),
    sphere = new T.SphereGeometry(1, 20, 14);
  const gold = '#d69a50',
    ink = '#112535',
    cream = '#fff0cf';
  function finish(color, metal = 0) {
    if (typeof color !== 'string') return color;
    const key = color + metal;
    if (!materials.has(key))
      materials.set(
        key,
        new T.MeshStandardMaterial({ color, roughness: metal ? 0.34 : 0.76, metalness: metal }),
      );
    return materials.get(key);
  }
  function shape(geometry, color, x, y, z, parent = group) {
    const mat = finish(color);
    geometries.add(geometry);
    const obj = new T.Mesh(geometry, mat);
    obj.position.set(x, y, z);
    parent.add(obj);
    if (parent === group) {
      const key = geometry.uuid + mat.uuid;
      if (!batches.has(key)) batches.set(key, []);
      batches.get(key).push(obj);
    }
    obj.receiveShadow = obj.castShadow = true;
    return obj;
  }
  function box(x, y, z, w, d, h, color, r = 0, parent) {
    const obj = shape(r ? new RoundedBoxGeometry(w, d, h, 2, r) : cube, color, x, y, z, parent);
    if (!r) obj.scale.set(w, d, h);
    return obj;
  }
  function ball(x, y, z, w, d, h, color, parent) {
    const obj = shape(sphere, color, x, y, z, parent);
    obj.scale.set(w, d, h);
    return obj;
  }
  const cylinders = new Map();
  function tube(x, y, z, r, h, color, ratio = 1, parent) {
    if (!cylinders.has(ratio))
      cylinders.set(ratio, new T.CylinderGeometry(1, ratio, 1, 40).rotateX(Math.PI / 2));
    const obj = shape(cylinders.get(ratio), color, x, y, z, parent);
    obj.scale.set(r, r, h);
    return obj;
  }
  function ring(x, y, z, r, width, color) {
    return shape(new T.TorusGeometry(r, width, 10, 88), color, x, y, z);
  }
  function headband(color, radius, x, bottom) {
    const half = [
      [0, 0],
      [0.039, -0.001],
      [0.056, -0.009],
      [0.063, -0.025],
      [0.064, bottom],
    ];
    const profile = [
      ...half
        .slice(1)
        .reverse()
        .map(([y, z]) => [-y, z]),
      ...half,
    ];
    const curve = new T.CatmullRomCurve3(profile.map(([y, z]) => new T.Vector3(0, y, z + radius)));
    const band = shape(new T.TubeGeometry(curve, 56, radius, 12), color, x, 0, 0, accessory);
    band.scale.x = 1.65;
    return band;
  }
  function light(x, y, z, color, power) {
    const lamp = new T.PointLight(color, power, 2, 2);
    lamp.position.set(x, y, z);
    group.add(lamp);
  }
  function sign(x, y, z, width, height, text, bg, fg, font = 'bold 105px sans-serif') {
    const canvas = document.createElement('canvas');
    canvas.height = 160;
    canvas.width = Math.round((160 * width) / height);
    const ctx = canvas.getContext('2d');
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, canvas.width, 160);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fg;
    ctx.font = font;
    ctx.fillText(text, canvas.width / 2, 85, canvas.width * 0.88);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    maps.add(map);
    const mat = new T.MeshBasicMaterial({ map, transparent: true });
    materials.set(mat.uuid, mat);
    const panel = shape(
      new T.PlaneGeometry(width, height).rotateX(Math.PI / 2).rotateZ(Math.PI / 2),
      mat,
      x,
      y,
      z,
    );
    panel.castShadow = false;
    return panel;
  }
  let update = () => {},
    tick = () => {};
  if (style === 'atelier') {
    const pine = '#18483e',
      oak = '#b96a3d',
      leaf = '#488552',
      clay = '#db7249',
      peach = finish('#ff936e');
    // Slatted storefront with a recessed shop sign and a scalloped canvas awning.
    box(-1.14, 0, 1.1, 0.1, 6, 2.5, '#f4cfa4');
    box(0, 0, 0.008, 6, 6, 0.016, '#af7950');
    for (let i = -15; i <= 15; i++) box(-1.07, i * 0.17, 1.2, 0.05, 0.008, 2.4, '#dfac7d');
    box(-1, 0, 1.04, 0.12, 1.38, 1.84, pine, 0.045);
    box(-0.931, 0, 1.04, 0.024, 1.28, 1.74, gold, 0.02);
    box(-0.91, 0, 1.04, 0.025, 1.25, 1.71, pine, 0.02);
    sign(-0.89, 0, 1.73, 1.15, 0.18, 'Atelier  09', null, cream, 'italic 132px Georgia');
    sign(-0.89, 0, 1.565, 0.8, 0.065, 'F L O W E R S    &    G I F T S', null, '#f7ca8b');
    for (let i = -10; i <= 10; i++) {
      const y = i * 0.2,
        c = i % 2 ? cream : '#df7754';
      box(-0.76, y, 2.055, 0.72, 0.201, 0.04, c).rotation.y = 0.32;
      ball(-0.425, y, 1.944, 0.018, 0.101, 0.088, c);
    }
    for (const side of [-1, 1]) {
      for (const z of [0.61, 1.12, 1.63]) {
        box(-0.74, side * 1.07, z, 0.45, 0.75, 0.055, oak, 0.018);
        for (let i = 0; i < 3; i++) {
          const y = side * (0.781 + i * 0.24);
          tube(-0.71, y, z + 0.105, 0.081, 0.16, [clay, pine, cream][i], 0.74);
          for (let j = -2; j <= 2; j++)
            ball(-0.7, y + 0.042 * j, z + 0.24, 0.036, 0.028, 0.112, j % 2 ? leaf : '#7ba354').rotation.x =
              -0.4 * j;
        }
      }
      tube(-0.45, side * 0.56, 1.815, 0.005, 0.29, ink);
      tube(-0.45, side * 0.56, 1.67, 0.042, 0.095, finish(gold, 0.55), 2.6);
      ball(-0.45, side * 0.56, 1.615, 0.04, 0.04, 0.04, cream);
      light(-0.39, side * 0.56, 1.58, '#ffd298', 0.38);
    }
    box(0.39, 0, 0.325, 0.43, 2.7, 0.65, pine, 0.04);
    for (let i = -26; i <= 26; i++) box(0.611, i * 0.05, 0.32, 0.016, 0.028, 0.61, '#306353');
    box(0.397, 0, 0.667, 0.51, 2.74, 0.084, '#dfac76', 0.026);
    box(0.647, 0, 0.635, 0.01, 2.68, 0.009, gold);
    sign(0.635, 0, 0.489, 0.65, 0.12, 'A T E L I E R    0 9', pine, cream);
    function bloom(x, y, z, r, c, parent) {
      for (let i = 0; i < 7; i++) {
        const a = (2 * Math.PI * i) / 7;
        const petal = ball(
          x,
          y + Math.cos(a) * r * 0.61,
          z + Math.sin(a) * r * 0.61,
          r * 0.31,
          r * 0.61,
          r * 0.373,
          c,
          parent,
        );
        petal.rotation.x = a;
      }
      ball(x + r * 0.23, y, z, r * 0.32, r * 0.38, r * 0.38, '#f7af39', parent);
    }
    for (const side of [-1, 1]) {
      const base = side * 0.515;
      tube(0.418, base, 0.816, 0.104, 0.21, side > 0 ? '#e4885b' : cream, 0.76);
      tube(0.418, base, 0.91, 0.111, 0.023, finish(gold, 0.5));
      for (let j = 0; j < 11; j++) {
        const x = 0.408 + 0.061 * Math.cos(j * 2.4),
          y = base + 0.042 * ((j % 5) - 2),
          h = 0.16 + 0.075 * Math.sin(j * 4) + 0.035 * (j % 3);
        tube(x, y, 0.9 + h / 2, 0.004, h, leaf);
        ball(x, y, 0.943 + h * 0.35, 0.016, 0.031, 0.083, j % 2 ? leaf : pine).rotation.x =
          0.82 * (j % 2 ? 1 : -1);
        bloom(
          x,
          y,
          0.9 + h,
          0.048 + (j % 3) * 0.009,
          side > 0 ? peach : [cream, '#fcbb55', '#ef6759'][j % 3],
        );
      }
    }
    for (let i = 0; i < 3; i++)
      box(0.44, -0.258, 0.718 + 0.014 * i, 0.187, 0.145, 0.012, i % 2 ? pine : cream, 0.004).rotation.z =
        0.14 * i;
    headband(pine, 0.005, 0.031, -0.048);
    for (const side of [-1, 1]) {
      ball(0.04, side * 0.037, 0.016, 0.008, 0.03, 0.012, leaf, accessory).rotation.x = side * 0.43;
      ball(0.043, side * 0.036, 0.002, 0.009, 0.022, 0.011, pine, accessory).rotation.x = -side * 0.26;
    }
    bloom(0.055, 0, 0.01, 0.026, peach, accessory);
    update = (state) => peach.color.set(state.petal || '#ff936e');
  } else if (style === 'lobby') {
    const amber = '#fbc03c',
      stone = '#cfbda4',
      graphite = '#273337',
      brass = finish(gold, 0.68);
    box(0, 0, 0.005, 7, 7, 0.01, stone);
    box(-1.55, 0, 1.2, 0.1, 6, 2.5, graphite);
    for (let i = -25; i <= 25; i++) box(-1.46, i * 0.093, 1.23, 0.065, 0.043, 2.46, '#885233');
    for (const side of [-1, 1]) {
      box(-0.91, side * 1.16, 1.16, 0.75, 0.316, 2.32, stone, 0.025);
      box(-0.52, side * 1.16, 1.16, 0.025, 0.022, 2.3, cream);
      light(-0.5, side * 1.16, 1.7, '#ffdd97', 0.72);
    }
    box(-1.23, 0, 1.32, 0.14, 1.87, 1.39, graphite, 0.03);
    sign(-1.148, -0.1, 1.79, 1.51, 0.16, 'M E T R O    M U S E U M', null, cream);
    box(-1.144, 0, 1.641, 0.01, 1.64, 0.01, amber);
    sign(-1.14, -0.57, 1.34, 0.45, 0.37, '12', amber, ink, 'bold 136px sans-serif');
    sign(-1.14, 0.57, 1.34, 0.44, 0.37, '↗', null, amber, 'bold 148px sans-serif');
    const doors = [],
      lamps = finish('#eca022');
    for (const side of [-1, 1]) {
      box(0.34, side * 0.542, 0.44, 0.49, 0.164, 0.88, graphite, 0.04);
      box(0.34, side * 0.542, 0.884, 0.47, 0.152, 0.04, brass, 0.018);
      box(0.592, side * 0.542, 0.74, 0.012, 0.116, 0.025, lamps, 0.005);
      box(0.45, side * 0.54, 0.91, 0.115, 0.114, 0.021, ink, 0.009);
      for (let i = -2; i <= 2; i++) box(0.45 + i * 0.018, side * 0.54, 0.922, 0.003, 0.076, 0.002, lamps);
      const door = new T.Group();
      group.add(door);
      door.position.set(0.465, side * 0.46, 0.38);
      box(0, -side * 0.221, 0, 0.025, 0.442, 0.49, '#52696b', 0.012, door);
      box(0, -side * 0.221, 0.25, 0.035, 0.445, 0.033, amber, 0.009, door);
      for (let i = 0; i < 5; i++)
        box(0.017, -side * (0.072 + i * 0.074), 0.13, 0.006, 0.022, 0.116, cream, 0, door).rotation.x = -0.51;
      doors.push(door);
    }
    tube(0, 0, 0.004, 0.091, 0.048, graphite, 0.95, accessory);
    tube(0, 0, -0.013, 0.088, 0.008, brass, 1, accessory);
    ball(0.059, 0, -0.022, 0.055, 0.076, 0.006, graphite, accessory);
    ball(0.09, 0, 0.008, 0.004, 0.013, 0.013, brass, accessory);
    box(0.094, 0, 0.008, 0.002, 0.011, 0.011, graphite, 0.001, accessory).rotation.x = Math.PI / 4;
    let angle = 0,
      target = 0;
    update = (state) => {
      target = state.open ? 1.52 : 0;
      lamps.color.set(state.open ? '#35e4a1' : amber);
      lamps.emissive.copy(lamps.color).multiplyScalar(0.6);
    };
    tick = (_, dt) => {
      angle = motion.reduced() ? target : T.MathUtils.damp(angle, target, 6, dt);
      doors[0].rotation.z = -angle;
      doors[1].rotation.z = angle;
    };
  } else {
    const navy = '#10223e',
      blue = '#7397c5',
      ice = '#c3e4ff',
      silver = finish(blue, 0.53);
    box(-1.6, 0, 1.35, 0.15, 10, 5, '#080c21');
    box(0, 0, 0.015, 7, 7, 0.03, navy);
    const stars = new Float32Array(1500);
    for (let i = 0; i < 500; i++)
      stars.set([-1.48, Math.sin(i * 376.11) * 2.9, 1.45 + 1.46 * Math.sin(i * 68.178)], i * 3);
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(stars, 3));
    const mat = new T.PointsMaterial({ color: ice, size: 0.014 });
    geometries.add(geo);
    materials.set(mat.uuid, mat);
    group.add(new T.Points(geo, mat));
    for (const [r, w, color] of [
      [1.08, 0.12, silver],
      [0.97, 0.014, ice],
      [1.27, 0.024, gold],
    ]) {
      ring(-1.29, 0, 1.03, r, w, color).rotation.y = Math.PI / 2;
    }
    for (let i = 0; i < 72; i++) {
      const a = (i * Math.PI) / 36;
      box(
        -1.163,
        1.085 * Math.cos(a),
        1.03 + 1.085 * Math.sin(a),
        0.012,
        i % 6 ? 0.042 : 0.105,
        0.01,
        i % 6 ? navy : cream,
      ).rotation.x = a;
    }
    sign(-1.14, 0, 1.75, 0.83, 0.12, 'O R B I T    /    0 3', navy, ice);
    for (const side of [-1, 1]) {
      const y = 0.525 * side;
      tube(0.205, y, 0.395, 0.146, 0.744, silver, 1.14);
      tube(0.205, y, 0.72, 0.15, 0.104, navy);
      tube(0.205, y, 0.787, 0.146, 0.012, ice);
      light(0.25, y, 0.864, '#609bff', 0.17);
    }
    const planet = finish('#9fbaf4');
    const body = new T.Group();
    group.add(body);
    body.position.set(0.205, 0.525, 1.108);
    ball(0, 0, 0, 0.179, 0.179, 0.179, planet, body);
    for (let i = 0; i < 33; i++) {
      const z = (i + 0.5) / 16.5 - 1,
        r = Math.sqrt(1 - z * z),
        a = i * 2.4;
      const point = new T.Vector3(r * Math.cos(a), r * Math.sin(a), z);
      const crater = ball(
        ...point.clone().multiplyScalar(0.177).toArray(),
        0.011 + (i % 4) * 0.006,
        0.01 + (i % 4) * 0.005,
        0.004,
        planet,
        body,
      );
      crater.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), point);
    }
    ring(0.205, 0.525, 1.108, 0.226, 0.004, gold).rotation.x = 0.38;
    tube(0.205, -0.525, 0.818, 0.105, 0.04, navy);
    const scale = sign(0.355, -0.525, 0.65, 0.26, 0.104, '16.2 N', ink, ice);
    const screen = scale.material.map.image,
      ctx = screen.getContext('2d');
    box(0.205, -0.525, 0.904, 0.135, 0.167, 0.135, gold, 0.019);
    box(0.205, -0.525, 0.99, 0.028, 0.084, 0.035, navy, 0.009);
    for (const y of [-0.58, -0.47]) box(0.205, y, 0.904, 0.139, 0.013, 0.138, navy, 0.005);
    tube(0.0, 0, 0.218, 0.235, 0.41, silver, 1.15);
    tube(0.0, 0, 0.432, 0.235, 0.038, ice);
    tube(0.0, 0, 0.56, 0.196, 0.231, navy);
    tube(0.0, 0, 0.695, 0.202, 0.034, silver);
    headband(navy, 0.008, 0, -0.06);
    headband(silver, 0.004, 0, -0.055).position.z = 0.01;
    for (const side of [-1, 1]) {
      for (const [offset, radius, width, color] of [
        [0.065, 0.042, 0.016, navy],
        [0.077, 0.039, 0.014, silver],
        [0.085, 0.032, 0.008, planet],
        [0.09, 0.012, 0.004, ice],
      ])
        tube(0, side * offset, -0.071, radius, width, color, 1, accessory).rotation.x = Math.PI / 2;
    }
    update = (state) => {
      planet.color.set(state.tint || blue);
      ctx.fillStyle = ink;
      ctx.fillRect(0, 0, screen.width, 160);
      ctx.fillStyle = ice;
      ctx.fillText(state.force + ' N', screen.width / 2, 85, screen.width * 0.92);
      scale.material.map.needsUpdate = true;
    };
    tick = (time) => {
      if (!motion.reduced()) body.rotation.z = time * 0.16;
    };
  }
  const instances = [];
  for (const items of batches.values()) {
    if (items.length < 3) continue;
    const first = items[0];
    const batch = new T.InstancedMesh(first.geometry, first.material, items.length);
    batch.castShadow = batch.receiveShadow = true;
    items.forEach((item, i) => {
      item.updateMatrix();
      batch.setMatrixAt(i, item.matrix);
      item.removeFromParent();
    });
    group.add(batch);
    instances.push(batch);
  }
  return {
    update,
    tick,
    dispose() {
      group.removeFromParent();
      accessory.removeFromParent();
      for (const item of [...materials.values(), ...geometries, ...maps, ...instances]) item.dispose();
    },
  };
}
