import { holidayDecorations } from '../ui/theme.js';
import { teams } from '../create/storage.js';
import { robotLabel } from './robot-label.js';
import { headCover } from '../rendering/materials.js';
import {
  Vector3,
  Group,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  SphereGeometry,
  BoxGeometry,
  CylinderGeometry,
  CapsuleGeometry,
  PlaneGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  DataTexture,
  SRGBColorSpace,
  Color,
  DoubleSide,
} from 'three';

function geometry({ type, size: [x, y, z], vertices, faces, uv, indices }) {
  switch (type) {
    case 0:
      return new PlaneGeometry(x ? x * 2 : 10, y ? y * 2 : 10);
    case 2:
      return new SphereGeometry(x, 32, 20);
    case 3:
      return new CapsuleGeometry(x, 2 * y, 10, 32).rotateX(Math.PI / 2);
    case 4:
      return new SphereGeometry(1, 32, 20).scale(x, y, z);
    case 5:
      return new CylinderGeometry(x, x, 2 * y, 48).rotateX(Math.PI / 2);
    case 6:
      return new BoxGeometry(2 * x, 2 * y, 2 * z);
    case 7: {
      const result = new BufferGeometry();
      result.setAttribute('position', new Float32BufferAttribute(vertices, 3));
      result.setIndex(Array.from(faces));
      const triangles = result.toNonIndexed();
      result.dispose();
      if (uv) {
        const coords = new Float32Array(indices.length * 2);
        indices.forEach((i, j) => {
          coords[2 * j] = uv[2 * i];
          coords[2 * j + 1] = 1 - uv[2 * i + 1];
        });
        triangles.setAttribute('uv', new Float32BufferAttribute(coords, 2));
      }
      triangles.computeVertexNormals();
      return triangles;
    }
    default:
      throw Error('Unsupported geometry: ' + type);
  }
}

export function renderEnvironment(visual, { geoms, lights, robots }) {
  const root = new Group(),
    bodies = new Map();
  root.rotation.x = -Math.PI / 2;
  function body(id) {
    if (!bodies.has(id)) {
      const group = new Group();
      group.name = 'body_' + id;
      bodies.set(id, group);
      root.add(group);
    }
    return bodies.get(id);
  }
  for (const geom of geoms) {
    const [r, g, b, opacity] = geom.rgba;
    if (!opacity) continue;
    const material = new MeshStandardMaterial({
      color: new Color(r, g, b),
      transparent: opacity < 1,
      opacity,
      side: DoubleSide,
    });
    if (geom.texture) {
      const { width, height, channels, bytes } = geom.texture;
      const rgba = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        for (let j = 0; j < 3; j++) rgba[i * 4 + j] = bytes[i * channels + (channels >= 3 ? j : 0)];
        rgba[i * 4 + 3] = channels === 4 ? bytes[i * 4 + 3] : 255;
      }
      material.map = new DataTexture(rgba, width, height);
      material.map.colorSpace = SRGBColorSpace;
      material.map.needsUpdate = true;
    }
    const mesh = new Mesh(geometry(geom), material);
    mesh.position.fromArray(geom.pos);
    const [w, x, y, z] = geom.quat;
    mesh.quaternion.set(x, y, z, w);
    mesh.castShadow = mesh.receiveShadow = true;
    const group = body(geom.body);
    group.userData.name = geom.name;
    group.add(mesh);
  }
  for (const { body: id, pos, color } of lights) {
    const light = new PointLight(new Color(...color), 1);
    light.position.fromArray(pos);
    body(id).add(light);
  }
  const borrowed = [],
    covers = [];
  for (const { spec, bodies: indices } of robots) {
    for (const source of visual.robotBodies(spec)) {
      if (!source) continue;
      const key = source.userData.name;
      if (!Object.hasOwn(indices, key)) continue;
      const group = body(indices[key]);
      group.userData.name = spec.id + '/' + key;
      for (const child of source.children) {
        const clone = child.clone();
        clone.visible = true;
        if (key === 'head_pitch_link') {
          const cover = headCover(clone, spec.color);
          if (cover) covers.push(cover);
        }
        group.add(clone);
        borrowed.push(clone);
      }
    }
  }
  const labels = new Map(),
    point = new Vector3();
  let stage;
  function onMessage({ detail }) {
    if (detail) {
      const label = labels.get(detail.from);
      if (root.visible && label?.head.visible) label.post(detail);
    } else for (const { stack } of labels.values()) stack.replaceChildren();
  }
  function positionLabels() {
    if (!stage) return;
    const {
      camera,
      renderer: { domElement },
    } = stage;
    const width = domElement.clientWidth,
      height = domElement.clientHeight;
    for (const { head, root: anchor, position } of labels.values()) {
      head.localToWorld(point.set(0, 0, holidayDecorations ? 0.34 : 0.19)).project(camera);
      const visible =
        root.visible &&
        head.visible &&
        Math.max(Math.abs(point.z), Math.abs(point.x), Math.abs(point.y)) <= 1;
      anchor.style.visibility = visible ? '' : 'hidden';
      if (visible)
        position(Math.round(((1 + point.x) * width) / 2), Math.round(((1 - point.y) * height) / 2));
    }
  }
  visual.scene.add(root);
  return {
    bodies: [...bodies.values()],
    showLabels(visible) {
      for (const label of labels.values()) label.root.inert = !visible;
      positionLabels();
    },
    labels(view, choose) {
      stage = view;
      for (const { spec, bodies: indices } of robots) {
        const head = bodies.get(indices.head_pitch_link);
        if (!head) continue;
        const id = spec.id;
        labels.set(id, { head, ...robotLabel(id, spec.color, choose) });
      }
      teams.sim.events.addEventListener('change', onMessage);
      stage.controls.addEventListener('change', positionLabels);
    },
    select(id) {
      for (const [key, { badge }] of labels) {
        badge.setAttribute(badge.matches('button') ? 'aria-pressed' : 'aria-current', String(id === key));
      }
    },
    highlight(id) {
      for (const [key, { badge }] of labels) badge.classList.toggle('highlight', id === key);
    },
    update(poses) {
      for (const [id, group] of bodies) {
        const i = id * 7;
        group.position.fromArray(poses, i);
        group.quaternion.set(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 3]);
      }
      positionLabels();
    },
    dispose() {
      stage?.controls.removeEventListener('change', positionLabels);
      teams.sim.events.removeEventListener('change', onMessage);
      labels.forEach((label) => label.root.remove());
      root.removeFromParent();
      for (const cover of covers) cover.dispose();
      for (const mesh of borrowed) mesh.removeFromParent();
      root.traverse((node) => {
        node.geometry?.dispose();
        node.material?.map?.dispose();
        node.material?.dispose();
      });
    },
  };
}
