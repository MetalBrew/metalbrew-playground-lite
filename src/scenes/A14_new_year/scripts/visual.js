import * as T from 'three';

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const node = new T.Mesh(geometry, material);
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function cylinder(parent, radius, height, z, material, top = radius) {
  const node = mesh(parent, new T.CylinderGeometry(top, radius, height, 40), material, 0, 0, z);
  node.rotation.x = Math.PI / 2;
  return node;
}

const gold = new T.MeshStandardMaterial({ color: 0xffbb42, metalness: 0.66, roughness: 0.27 });
const black = new T.MeshStandardMaterial({ color: 0x15101d, roughness: 0.26 });
const red = new T.MeshStandardMaterial({ color: 0xc01912, roughness: 0.32 });

function brush(wrist) {
  const pen = new T.Group();
  wrist.add(pen);
  cylinder(pen, 0.009, 0.325, 0.016, red);
  cylinder(pen, 0.011, 0.036, -0.137, black);
  cylinder(pen, 0.01, 0.028, 0.17, black);
  for (const z of [-0.155, -0.148, -0.121, -0.115, 0.15, 0.156, 0.183])
    cylinder(pen, 0.0113, 0.003, z, gold);
  mesh(pen, new T.TorusGeometry(0.009, 0.002, 8, 28), gold, 0, 0, 0.192).rotation.x = Math.PI / 2;
  const twist = [];
  for (let i = 0; i <= 80; i++) twist.push(new T.Vector3(0.009 * Math.cos(i / 6), 0.009 * Math.sin(i / 6), 0.05 + i * 0.0012));
  mesh(pen, new T.TubeGeometry(new T.CatmullRomCurve3(twist), 80, 0.0015, 6), gold);
  return pen;
}

function bristles(root) {
  const radii = [0.004, 0.005, 0.0055, 0.0045, 0.0035, 0.0016];
  const sections = [];
  const vertical = new T.Vector3(0, 1, 0);
  const start = new T.Vector3(), delta = new T.Vector3();
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 5; j++)
      sections.push(mesh(root, new T.CylinderGeometry(radii[j + 1], radii[j], 1, 10), black));
  return (points) => {
    for (let i = 0; i < sections.length; i++) {
      const node = sections[i];
      const k = 3 * (i + Math.floor(i / 5));
      start.fromArray(points, k);
      delta.fromArray(points, k + 3).sub(start);
      node.position.copy(start).addScaledVector(delta, 0.5);
      node.scale.y = delta.length() + 0.0006;
      node.quaternion.setFromUnitVectors(vertical, delta.normalize());
    }
  };
}

function seal(root) {
  const pad = new T.Group();
  root.add(pad);
  pad.position.set(0.43, 0.326, 0.7403);
  cylinder(pad, 0.047, 0.013, 0.0065, black);
  cylinder(pad, 0.046, 0.002, 0.013, gold);
  cylinder(pad, 0.042, 0.002, 0.014, red);
  const stamp = new T.Group();
  root.add(stamp);
  const jade = new T.MeshStandardMaterial({ color: 0x397563, roughness: 0.23 });
  mesh(stamp, new T.BoxGeometry(0.036, 0.044, 0.032), jade, 0, 0, 0.016);
  mesh(stamp, new T.BoxGeometry(0.0365, 0.0445, 0.003), gold, 0, 0, 0.029);
  cylinder(stamp, 0.016, 0.017, 0.04, gold, 0.009);
  cylinder(stamp, 0.009, 0.09, 0.093, jade);
  cylinder(stamp, 0.012, 0.005, 0.138, gold);
  const offset = new T.Vector3(0.15051, -0.0229, -0.08842);
  const alignment = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), new T.Vector3(0.0999, -0.0233, 0.9947).normalize());
  return (poses, wrist) => {
    if (wrist == null) {
      stamp.position.set(0.43, 0.326, 0.755);
      stamp.quaternion.identity();
    } else {
      const k = wrist * 7;
      stamp.quaternion.set(poses[k + 4], poses[k + 5], poses[k + 6], poses[k + 3]);
      stamp.position.fromArray(poses, k);
      stamp.translateOnAxis(offset, 1);
      stamp.quaternion.multiply(alignment);
    }
    return stamp.position;
  };
}

function sheet(root) {
  const logo = new Path2D('M 0,4 L 8,4 L 8,14 C 8,15.757329 8.073273,17.52162 8.45241,19.2432 C 8.696382,20.351025 9.064016,21.435907 9.597611,22.438912 C 10.043295,23.276668 10.605012,24.052126 11.276443,24.723557 C 11.947874,25.394988 12.723332,25.956705 13.561088,26.402389 C 14.564093,26.935984 15.648975,27.303618 16.7568,27.54759 C 18.47838,27.926727 20.242671,28 22,28 C 23.757329,28 25.52162,27.926727 27.2432,27.54759 C 28.351025,27.303618 29.435907,26.935984 30.438912,26.402389 C 31.276668,25.956705 32.052126,25.394988 32.723557,24.723557 C 33.394988,24.052126 33.956705,23.276668 34.402389,22.438912 C 34.935984,21.435907 35.303618,20.351025 35.54759,19.2432 C 35.926727,17.52162 36,15.757329 36,14 L 36,4 L 40,4 L 40,0 L 48,0 L 48,7 L 44,7 L 44,14 C 44,16.337849 43.864381,18.675196 43.360375,20.963779 C 42.960213,22.78083 42.339808,24.552122 41.465128,26.196267 C 40.648014,27.732206 39.611051,29.149772 38.380412,30.380412 C 37.149772,31.611051 35.732206,32.648014 34.196267,33.465128 C 32.552122,34.339808 30.78083,34.960213 28.963779,35.360375 C 26.675196,35.864381 24.337849,36 22,36 C 19.662151,36 17.324804,35.864381 15.036221,35.360375 C 13.21917,34.960213 11.447878,34.339808 9.803733,33.465128 C 8.267794,32.648014 6.850228,31.611051 5.619588,30.380412 C 4.388949,29.149772 3.351986,27.732206 2.534872,26.196267 C 1.660192,24.552122 1.039787,22.78083 0.639625,20.963779 C 0.135619,18.675196 0,16.337849 0,14 L 0,4 Z M 15,11 A 2,2 0 0,1 19,11 L 19,17 A 2,2 0 0,1 15,17 L 15,11 Z M 25,11 A 2,2 0 0,1 29,11 L 29,17 A 2,2 0 0,1 25,17 L 25,11 Z');
  const canvas = document.createElement('canvas');
  canvas.width = 1800;
  canvas.height = 1200;
  const ctx = canvas.getContext('2d');
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const paper = mesh(root, new T.PlaneGeometry(0.486, 0.324), new T.MeshStandardMaterial({ map, roughness: 1 }), 0.488, 0, 0.7406);
  paper.rotation.z = -Math.PI / 2;
  let last = Infinity, x, y, width, stamped;
  return ({ writingTime, pressure, hairs }, base) => {
    if (writingTime < last) {
      ctx.fillStyle = '#fffdf8';
      ctx.fillRect(0, 0, 1800, 1200);
      ctx.fillStyle = '#16131a';
      map.needsUpdate = true;
      width = 0;
      stamped = false;
    }
    last = writingTime;
    if (!stamped && base.z <= 0.7416 && base.y < 0.22) {
      ctx.save();
      ctx.translate(900 - base.y / 0.00027, 600 + (0.488 - base.x) / 0.00027);
      ctx.scale(3, 3);
      ctx.translate(-24, -18);
      ctx.fillStyle = '#b82216';
      ctx.fill(logo, 'evenodd');
      ctx.restore();
      stamped = true;
      map.needsUpdate = true;
    }
    let count = 0, u = 0, v = 0;
    if (pressure > 0) {
      for (let i = 15; i < hairs.length; i += 18) {
        if (hairs[i + 2] > 0.7428) continue;
        count++;
        u += hairs[i];
        v += hairs[i + 1];
      }
    }
    if (!count) {
      width = 0;
      return;
    }
    u = 600 + (0.488 - u / count) / 0.00027;
    v = 900 - v / count / 0.00027;
    const size = pressure * (0.32 + count * 0.043);
    const steps = width ? Math.max(1, Math.ceil(Math.hypot(v - x, u - y) / 3)) : 1;
    for (let j = 1; j <= steps; j++) {
      const f = j / steps;
      const r = size * f + width * (1 - f);
      const px = width ? x + (v - x) * f : v;
      const py = width ? y + (u - y) * f : u;
      ctx.beginPath();
      ctx.ellipse(px, py, r, r * 0.72, -0.58, 0, 2 * Math.PI);
      ctx.fill();
      const edge = r * (0.85 + 0.06 * Math.sin(px));
      ctx.fillRect(px + edge, py - r * 0.58, 2, 2);
      ctx.fillRect(px - edge, py + r * 0.51, 2, 2);
    }
    x = v;
    y = u;
    width = size;
    map.needsUpdate = true;
  };
}

function study(root) {
  const felt = new T.MeshStandardMaterial({ color: 0x213737, roughness: 1 });
  const stone = new T.MeshStandardMaterial({ color: 0x292627, roughness: 0.76 });
  const bronze = new T.MeshStandardMaterial({ color: 0xb17a42, metalness: 0.53, roughness: 0.37 });
  mesh(root, new T.BoxGeometry(0.45, 0.68, 0.0003), felt, 0.488, 0, 0.7402);
  for (const side of [-1, 1]) {
    mesh(root, new T.BoxGeometry(0.23, 0.018, 0.01), bronze, 0.488, side * 0.248, 0.7456);
    for (const end of [-1, 1])
      mesh(root, new T.BoxGeometry(0.003, 0.0182, 0.0102), gold, 0.488 + end * 0.104, side * 0.248, 0.7456);
  }
  const rest = new T.Group();
  root.add(rest);
  rest.position.set(0.782, 0.025, 0.74);
  rest.rotation.z = -0.08;
  const rosewood = new T.MeshStandardMaterial({ color: 0x552616, roughness: 0.41 });
  for (const y of [-0.1, 0.1]) {
    mesh(rest, new T.BoxGeometry(0.084, 0.022, 0.009), rosewood, 0, y, 0.0045);
    for (const side of [-1, 1])
      mesh(rest, new T.BoxGeometry(0.012, 0.018, 0.033), rosewood, side * 0.017, y, 0.019).rotation.y = side * 0.55;
  }
  const spare = new T.Group();
  rest.add(spare);
  spare.position.z = 0.026;
  spare.rotation.x = Math.PI / 2;
  cylinder(spare, 0.009, 0.285, 0, rosewood);
  cylinder(spare, 0.01, 0.035, -0.13, black);
  for (const z of [-0.147, -0.114, 0.14]) cylinder(spare, 0.0105, 0.003, z, gold);
  cylinder(spare, 0.009, 0.021, -0.158, black, 0.01);
  cylinder(spare, 0.0004, 0.032, -0.184, black, 0.009);
  const well = new T.Group();
  root.add(well);
  well.position.set(0.731, -0.399, 0.74);
  cylinder(well, 0.078, 0.026, 0.013, stone, 0.074);
  mesh(well, new T.TorusGeometry(0.067, 0.007, 12, 64), stone, 0, 0, 0.026);
  cylinder(well, 0.061, 0.002, 0.027, new T.MeshStandardMaterial({ color: 0x09070c, roughness: 0.12 }));
  const room = new T.MeshStandardMaterial({ color: 0x70503a, roughness: 0.85 });
  for (let i = -11; i <= 11; i++)
    mesh(root, new T.BoxGeometry(4.8, 0.176, 0.015), room, 0, i * 0.178, -0.008);
  const vase = new T.Group();
  root.add(vase);
  vase.position.set(0.778, 0.44, 0.74);
  const profile = [[0, 0], [0.038, 0], [0.04, 0.009], [0.057, 0.042], [0.06, 0.07], [0.052, 0.093],
    [0.022, 0.133], [0.017, 0.159], [0.02, 0.175], [0.016, 0.175], [0.012, 0.155]];
  mesh(vase, new T.LatheGeometry(profile.map(([r, z]) => new T.Vector2(r, z)), 48),
    new T.MeshStandardMaterial({ color: 0x78a599, roughness: 0.21, side: T.DoubleSide })).rotation.x = Math.PI / 2;
  const bark = new T.MeshStandardMaterial({ color: 0x422417 });
  const plum = new T.MeshStandardMaterial({ color: 0xbb1931, roughness: 0.74 });
  const petal = new T.SphereGeometry(0.006, 8, 6);
  for (const [i, side] of [-1, 1, -0.55].entries()) {
    const branch = new T.CatmullRomCurve3([
      new T.Vector3(0, 0, 0.13), new T.Vector3(0, 0, 0.173),
      new T.Vector3(0.014 * i, 0.04 * side, 0.245),
      new T.Vector3(0.024 * i, 0.132 * side, 0.29 + 0.038 * i),
      new T.Vector3(0.04 * i, 0.19 * side, 0.352 + 0.047 * i),
    ]);
    mesh(vase, new T.TubeGeometry(branch, 20, 0.0024, 6), bark);
    for (let j = 0; j < 7; j++) {
      const flower = new T.Group();
      vase.add(flower);
      flower.position.copy(branch.getPoint(0.42 + j * 0.094));
      flower.rotation.set(0.53 * j, 0.85 * i + j, j);
      for (let k = 0; k < 5; k++) {
        const a = k * Math.PI * 0.4;
        mesh(flower, petal, plum, 0.007 * Math.cos(a), 0.007 * Math.sin(a), 0).scale.z = 0.58;
      }
      mesh(flower, petal, gold).scale.setScalar(0.6);
    }
  }
}

export function initialize(root) {
  study(root);
  const draw = sheet(root);
  const moveSeal = seal(root);
  const brushGroup = new T.Group();
  root.add(brushGroup);
  const pen = brush(brushGroup);
  const bend = bristles(brushGroup);
  return ({ poses, status }) => {
    brushGroup.visible = status?.pen != null;
    if (!brushGroup.visible) return;
    const k = status.pen * 7;
    pen.position.fromArray(poses, k);
    pen.quaternion.set(poses[k + 4], poses[k + 5], poses[k + 6], poses[k + 3]);
    pen.rotateZ(status.turn);
    bend(status.hairs);
    draw(status, moveSeal(poses, status.sealWrist));
  };
}
