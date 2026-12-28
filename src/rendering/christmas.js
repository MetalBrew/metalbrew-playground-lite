import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Points,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { decorationLayer } from './render-state.js';
import { motion } from '../ui/lite-motion.js';
import { performanceMode } from '../ui/performance-mode.js';

const tau = 2 * Math.PI;
const { sin, cos } = Math;

function painted(geometry, color) {
  const rgb = new Color(color),
    colors = [];
  for (let i = 0; i < geometry.attributes.position.count; i++) colors.push(rgb.r, rgb.g, rgb.b);
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.deleteAttribute('uv');
  return geometry;
}

function rings(steps, segments, point) {
  const positions = [],
    colors = [],
    indices = [];
  for (let j = 0; j <= steps; j++) {
    for (let i = 0; i < segments; i++) {
      const [x, y, z, color] = point(j, (tau * i) / segments);
      positions.push(x, y, z);
      colors.push(color.r, color.g, color.b);
      if (!j) continue;
      const a = (j - 1) * segments + i,
        b = (j - 1) * segments + ((i + 1) % segments);
      indices.push(a, a + segments, b, b, a + segments, b + segments);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function santaHat() {
  const red = new Color('#e81736'),
    cream = '#fff7e9';
  const felt = rings(28, 36, (i, angle) => {
    const t = i / 28,
      bend = 2.2 * t * t;
    const r = 0.08 * (1 - 0.96 * t) * (1 + 0.043 * cos(7 * angle + t * 4) + 0.023 * sin(11 * angle - t * 3));
    return [
      r * cos(angle) - 0.028 * t,
      0.145 * t - 0.06 * t ** 4 - r * sin(angle) * sin(bend),
      0.132 * t * t + r * sin(angle) * cos(bend),
      red,
    ];
  });
  const trim = painted(
    new TorusGeometry(0.071, 0.019, 12, 72).scale(1, 1, 1.18).rotateX(-Math.PI / 2),
    cream,
  );
  const pom = painted(new SphereGeometry(0.026, 20, 14).translate(-0.028, 0.083, 0.132), cream);
  const mesh = new Mesh(
    mergeGeometries([felt, trim, pom]),
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.94 }),
  );
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(-0.014, -0.0235, 0.145);
  mesh.name = 'santa-hat';
  mesh.layers.set(decorationLayer);
  return mesh;
}

function fir(decorated) {
  const parts = [painted(new CylinderGeometry(0.032, 0.044, 0.28, 8).translate(0, 0.14, 0), '#553c30')];
  const tiers = decorated ? 6 : 4;
  const profile = decorated
    ? [
        [0.02, 0.03, 0x0e392f],
        [0.94, 0, 0x104639],
        [1, 0.06, 0x267058],
        [0.68, 0.34, 0x205741],
        [0.01, 1, 0x428068],
      ]
    : [
        [0.02, 0.03, 0x20424a],
        [0.95, 0, 0x1d4142],
        [1, 0.065, 0x487472],
        [0.83, 0.18, 0x345d64],
        [0.92, 0.15, 0x94b3c5],
        [0.94, 0.22, 0xe0f3ff],
        [0.56, 0.46, 0xf6fcff],
        [0.01, 1, 0x9dbdce],
      ];
  for (let k = 0; k < tiers; k++) {
    const t = k / (tiers - 1),
      width = 0.29 - 0.202 * t,
      base = 0.106 + t * 0.65;
    const h = 0.37 - 0.126 * t;
    parts.push(
      rings(profile.length - 1, decorated ? 48 : 20, (j, angle) => {
        const [r, y, color] = profile[j],
          a = angle + k * 2.4;
        const lobe = cos((decorated ? 8 : 5) * a) * 0.7 + sin(5 * a) * 0.35 + cos(3 * a) * 0.25;
        const radius = width * r * (1 + 0.119 * lobe);
        return [
          radius * cos(angle),
          base + h * (y - r * 0.094 * lobe),
          radius * sin(angle),
          new Color(color).multiplyScalar(0.85 + 0.17 * sin(angle + 1) + 0.08 * lobe),
        ];
      }),
    );
  }
  return mergeGeometries(parts);
}

function star() {
  const parts = [];
  for (const side of [1, -1]) {
    const face = rings(1, 10, (i, a) => {
      const r = cos(5 * a) > 0 ? 0.071 : 0.032;
      return [
        -i * r * sin(a) * side,
        1.042 + i * r * cos(a),
        (1 - i) * 0.025 * side,
        new Color(i ? '#ffac27' : '#fffbc2'),
      ];
    });
    parts.push(face);
  }
  return mergeGeometries(parts);
}

function present(x, z, w, h, turn, wrap, ribbon) {
  const band = w * 0.15;
  const box = (a, b, c, y, color) => painted(new BoxGeometry(a, b, c).translate(0, y, 0), color);
  const parts = [
    box(w, h, w, h / 2, wrap),
    box(w * 1.06, h * 0.23, w * 1.06, h * 0.92, wrap),
    box(band, h * 1.05, w * 1.07, h * 0.525, ribbon),
    box(w * 1.07, h * 1.055, band, h * 0.528, ribbon),
  ];
  for (const sign of [-1, 1]) {
    const loop = new TorusGeometry(w * 0.135, w * 0.022, 5, 16)
      .scale(1, 0.57, 1.8)
      .rotateZ(sign * 0.52)
      .translate(sign * 0.116 * w, h * 1.05 + 0.08 * w, 0);
    parts.push(painted(loop, ribbon));
  }
  return mergeGeometries(parts).rotateY(turn).translate(x, 0, z);
}

function christmasTree() {
  const group = new Group();
  const gifts = [
    [-0.255, 0.17, 0.18, 0.16, 0.3, '#c41132', '#ffd480'],
    [0.22, 0.21, 0.19, 0.2, -0.26, '#198178', '#fff2bd'],
    [0.04, 0.29, 0.138, 0.115, 0.13, '#e32b41', '#ffdf93'],
    [0.345, 0.1, 0.115, 0.115, 0.54, '#fac455', '#b8163a'],
  ];
  const parts = [fir(true), ...gifts.map((gift) => present(...gift))];
  const glow = [0, 1.045, 0.024],
    bulbs = [star()];
  for (let k = 0; k < 6; k++) {
    const radius = 0.28 - k * 0.041,
      n = 26 - 3 * k;
    for (let i = 0; i < n; i++) {
      const a = (tau * i) / n + k * 1.3;
      const x = radius * cos(a),
        y = 0.154 + k * 0.13 + 0.027 * cos(4 * a + k),
        z = radius * sin(a);
      if (i % 3 === 0) {
        parts.push(
          painted(
            new SphereGeometry(0.023, 9, 7).translate(x, y, z),
            ['#ffbe44', '#e11833', '#f8ebcc'][(i / 3) % 3],
          ),
        );
      } else {
        bulbs.push(painted(new SphereGeometry(0.009, 6, 4).translate(x, y, z), '#fff3ac'));
        glow.push(x, y, z);
      }
    }
  }
  const body = new Mesh(
    mergeGeometries(parts),
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.61, transparent: true }),
  );
  const lights = new Mesh(
    mergeGeometries(bulbs),
    new MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true }),
  );
  const halos = new BufferGeometry();
  halos.setAttribute('position', new Float32BufferAttribute(glow, 3));
  const halo = new Points(
    halos,
    new ShaderMaterial({
      uniforms: { brightness: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_PointSize = clamp((position.y > 1. ? 158. : 54.) * projectionMatrix[1][1] / gl_Position.w, 3., 88.);
      }`,
      fragmentShader: `
      uniform float brightness;
      void main() {
        float d = length(gl_PointCoord - .5);
        gl_FragColor = vec4(1., .55, .15, brightness * exp(-10. * d) * (1. - smoothstep(.36,.5,d)));
      }`,
    }),
  );
  const patches = [[0, 0, 0.55], ...gifts.map(([x, z, w]) => [x, z, w * 0.92])];
  const shadows = patches.map(([x, z, r]) => {
    const patch = new RingGeometry(0, r, 24, 5).rotateX(-Math.PI / 2);
    const alpha = [];
    for (let i = 0; i < patch.attributes.position.count; i++) {
      const d = Math.floor(i / 25) / 5;
      alpha.push(1, 1, 1, 0.55 * (1 - d * d) ** 2);
    }
    patch.setAttribute('color', new Float32BufferAttribute(alpha, 4));
    return patch.translate(x, 0.002, z);
  });
  const shade = new Mesh(
    mergeGeometries(shadows),
    new MeshBasicMaterial({
      color: '#10263c',
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      fog: false,
    }),
  );
  shade.renderOrder = -1;
  group.add(body, lights, halo, shade);
  return group;
}

function snowfall() {
  const geometry = new BufferGeometry(),
    positions = [];
  for (let i = 0; i < 1200; i++)
    positions.push(Math.random() * 14 - 7, Math.random() * 5, Math.random() * 14 - 7);
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const flakes = new Points(
    geometry,
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time: { value: 0 } },
      vertexShader: `
      uniform float time;
      varying float opacity;
      void main() {
        vec3 p = position;
        float seed = fract(position.x * 13.7);
        p.y = mod(p.y - time * (.15 + seed * .18), 5.);
        p.x += .17 * sin(time * .83 + position.z * 3.) + .25 * sin(position.y + time * .37);
        p.z += .13 * cos(position.x * 2. + time * .51);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
        float depth = gl_Position.w;
        gl_PointSize = clamp((9. + seed * 8.) / depth, 1.5, 5.);
        opacity = (.3 + .5 * seed) * smoothstep(.04,.5,p.y) * smoothstep(.7,2.,depth)
          * mix(.18, 1., smoothstep(.95,2.,length(p.xz)));
      }`,
      fragmentShader: `
      varying float opacity;
      void main() {
        gl_FragColor = vec4(.96, .99, 1., opacity * (1. - smoothstep(.15,.5,length(gl_PointCoord - .5))));
      }`,
    }),
  );
  flakes.renderOrder = 4;
  flakes.onBeforeRender = () => {
    geometry.setDrawRange(0, performanceMode ? 600 : 1200);
    flakes.material.uniforms.time.value = motion.reduced() ? 0 : performance.now() / 1000;
  };
  return flakes;
}

function nightSky() {
  const sky = new Mesh(
    new SphereGeometry(18, 40, 20),
    new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
      fragmentShader: `
      varying vec3 direction;
      void main() {
        float altitude = normalize(direction).y;
        gl_FragColor = vec4(mix(vec3(.10,.16,.23), vec3(.035,.046,.076), smoothstep(0.,.38,altitude)),1.);
      }`,
    }),
  );
  const stars = new BufferGeometry(),
    positions = [];
  for (let i = 0; i < 1700; i++) {
    const angle = Math.random() * tau,
      elevation = Math.random() * 1.1;
    positions.push(16 * cos(angle) * cos(elevation), 16 * sin(elevation), 16 * sin(angle) * cos(elevation));
  }
  stars.setAttribute('position', new Float32BufferAttribute(positions, 3));
  sky.add(
    new Points(
      stars,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `
      varying float brightness;
      void main() {
        float size = pow(fract(position.x * 41.), 4.);
        brightness = .33 + .67 * size;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_PointSize = 1.7 + size * 2.;
      }`,
        fragmentShader: `
      varying float brightness;
      void main() {
        gl_FragColor = vec4(.91,.95,1.,brightness * (1. - smoothstep(0.,.5,length(gl_PointCoord - .5))));
      }`,
      }),
    ),
  );
  return sky;
}

export function winterLandscape(camera) {
  const group = new Group();
  group.name = 'christmas';
  const forest = fir(false);
  const needles = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true });
  const tree = christmasTree(),
    sky = nightSky();
  const bank = new RingGeometry(1.6, 16, 128, 18).rotateX(-Math.PI / 2);
  const positions = bank.attributes.position,
    colors = [];
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      z = positions.getZ(i),
      r = Math.hypot(x, z);
    const drift = 0.5 + 0.25 * sin(x * 2.4 + z) + 0.25 * cos(z * 1.7 - x);
    const rise = Math.min(1, Math.max(0, (r - 3.9) / 2));
    positions.setY(i, -0.008 + rise * drift * 0.38);
    const shade = 0.73 + drift * 0.27;
    colors.push(shade, shade, 1, Math.min(1, (r - 1.6) / 2.4));
  }
  bank.setAttribute('color', new Float32BufferAttribute(colors, 4));
  const snow = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const ground = new Mesh(bank, snow);
  ground.renderOrder = -2;
  group.add(ground, snowfall(), sky);

  tree.scale.setScalar(1.65);
  const groves = [],
    trees = [tree, tree.clone(), tree.clone()];
  for (const copy of trees.slice(1)) {
    for (const part of copy.children) part.material = part.material.clone();
  }
  let seed = 1225;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let sector = 0; sector < 12; sector++) {
    const angle = (sector * tau) / 12;
    const stand = new InstancedMesh(forest, sector ? needles.clone() : needles, 8);
    stand.rotation.y = angle;
    for (let i = 0; i < stand.count; i++) {
      const row = Math.floor(i / 3),
        a = ((((i % 3) + random()) / 3 - 0.5) * tau) / 12;
      const r = 4.85 + row * 2.7 + random() * 1.5,
        h = 0.72 + row * 0.65 + random() * 1.45;
      const scale = h * (0.69 + 0.26 * random());
      stand.setMatrixAt(
        i,
        new Matrix4()
          .makeRotationY(random() * tau)
          .scale(new Vector3(scale, h, scale))
          .setPosition(r * sin(a), 0.02, -r * cos(a)),
      );
    }
    group.add(stand);
    groves.push(stand);
  }
  group.add(...trees);
  group.traverse((node) => node.layers.set(decorationLayer));

  const view = new Vector3();
  const center = new Vector3();
  function place(target) {
    center.copy(target);
    const yaw = Math.atan2(camera.position.x - target.x, camera.position.z - target.z);
    const distance = 1.8,
      right = 0.65;
    for (const [index, tree] of trees.entries()) {
      const a = yaw + (index * tau) / 3;
      tree.position.set(
        target.x + right * cos(a) - distance * sin(a),
        0,
        target.z - right * sin(a) - distance * cos(a),
      );
      tree.rotation.y = a + 0.15;
    }
  }
  let brightness;
  function updateVisibility() {
    camera.getWorldDirection(view);
    for (const tree of trees) {
      const dx = tree.position.x - center.x,
        dz = tree.position.z - center.z;
      const alpha = MathUtils.smoothstep((view.x * dx + view.z * dz) / Math.hypot(dx, dz), -0.16, 0.28);
      tree.visible = alpha > 0;
      const [body, lights, halo, shade] = tree.children;
      body.material.opacity = lights.material.opacity = shade.material.opacity = alpha;
      halo.material.uniforms.brightness.value = brightness * alpha;
    }
    for (const grove of groves) {
      const dot = -view.x * sin(grove.rotation.y) - view.z * cos(grove.rotation.y);
      grove.material.opacity = MathUtils.smoothstep(dot, -0.16, 0.28);
      grove.visible = grove.material.opacity > 0;
    }
  }
  function setTheme(light) {
    sky.visible = !light;
    brightness = light ? 0.32 : 2;
    for (const {
      children: [body],
    } of trees) {
      body.material.color.set(light ? '#ffffff' : '#e1cdc0');
      body.material.emissive.set(light ? '#000000' : '#250d02');
    }
    for (const grove of groves) grove.material.color.set(light ? '#d6e8ec' : '#67879f');
    snow.color.set(light ? '#e8f3f2' : '#41566b');
  }
  return { group, place, updateVisibility, setTheme };
}
