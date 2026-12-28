import { holidayDecorations } from '../ui/theme.js';
import { teams } from '../create/storage.js';
import { robotLabel } from './robot-label.js';
import { headCover } from '../rendering/materials.js';
import {
  Vector3,
  Quaternion,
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
  function clearMessages() {
    for (const { stack } of labels.values()) stack.replaceChildren();
  }
  function onMessage({ detail }) {
    if (detail) {
      const label = labels.get(detail.from);
      if (root.visible && label?.head.visible) label.post(detail);
    } else clearMessages();
  }
  function positionLabels() {
    if (!stage) return;
    const {
      camera,
      renderer: { domElement },
    } = stage;
    const width = domElement.clientWidth,
      height = domElement.clientHeight;
    const { left = 0, right = 0, top = 0, bottom = 0 } = stage.viewInsets;
    const minY = Math.max(top, 74) + 38;
    for (const { head, root: anchor, position } of labels.values()) {
      head.localToWorld(point.set(0, 0, holidayDecorations ? 0.34 : 0.19)).project(camera);
      let y = ((1 - point.y) * height) / 2;
      if (y < minY) {
        head.localToWorld(point.set(0, 0, -0.35)).project(camera);
        if (point.y <= 1) y = minY;
      }
      const x = ((1 + point.x) * width) / 2;
      const visible =
        root.visible &&
        head.visible &&
        Math.abs(point.z) <= 1 &&
        x >= 0 &&
        x <= width &&
        y >= 0 &&
        y <= height - bottom;
      anchor.style.visibility = visible ? '' : 'hidden';
      if (visible) {
        const radius = anchor.offsetWidth / 2;
        const edge = width - right;
        const at = Math.max(left + radius + 8, Math.min(edge - radius - 8, x));
        anchor.classList.toggle('editor-left', at + radius + anchor.offsetHeight + 12 > edge);
        position(Math.round(at), Math.round(y));
      }
    }
  }
  visual.scene.add(root);
  return {
    bodies: [...bodies.values()],
    clearMessages,
    showLabels(visible) {
      for (const label of labels.values()) label.root.inert = !visible;
      positionLabels();
    },
    labels(view, choose, place) {
      stage = view;
      for (const { spec, bodies: indices } of robots) {
        const head = bodies.get(indices.head_pitch_link);
        if (!head) continue;
        const id = spec.id;
        labels.set(id, { head, ...robotLabel(id, spec.color, choose, place) });
      }
      teams.sim.events.addEventListener('change', onMessage);
      stage.controls.addEventListener('change', positionLabels);
      stage.camera.addEventListener('projectionchange', positionLabels);
    },
    select(id) {
      for (const [key, { badge }] of labels) {
        badge.setAttribute(badge.matches('button') ? 'aria-pressed' : 'aria-current', String(id === key));
      }
    },
    highlight(id) {
      for (const [key, { badge }] of labels) badge.classList.toggle('highlight', id === key);
    },
    placement(id, poses) {
      const { bodies: indices } = robots.find((robot) => robot.spec.id === id);
      const i = (indices.lift_mast ?? indices.base_link) * 7;
      const origin = new Vector3().fromArray(poses, i);
      const initial = new Quaternion(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 3]);
      const position = origin.clone(),
        quaternion = initial.clone();
      const pivot = new Group();
      root.add(pivot);
      for (const index of Object.values(indices)) {
        const part = bodies.get(index);
        if (part) pivot.add(part);
      }
      const inverse = initial.invert();
      return {
        position,
        quaternion,
        change() {
          visual.viewport?.send('placeRobot', {
            id,
            position: position.toArray(),
            quaternion: quaternion.toArray(),
          });
          pivot.quaternion.multiplyQuaternions(quaternion, inverse);
          pivot.position.copy(origin).applyQuaternion(pivot.quaternion).negate().add(position);
          positionLabels();
        },
        dispose() {
          visual.viewport?.send('placeRobot', null);
          root.add(...pivot.children);
          pivot.removeFromParent();
          positionLabels();
        },
      };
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
      stage?.camera.removeEventListener('projectionchange', positionLabels);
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
