import { sans } from '../ui/typography.js';
import { msg } from '../locales/index.js';
import {
  Box3,
  CanvasTexture,
  DoubleSide,
  Group,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three';

import { overlayLayer } from './render-state.js';
import { scaleText } from '../teleop/controls.js';

export function createTeleopRuler() {
  const group = new Group();
  group.name = 'teleop-ruler';
  group.visible = false;
  group.quaternion.setFromRotationMatrix(
    new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(0, 1, 0)),
  );
  const geometry = new PlaneGeometry(1, 1);
  const material = new MeshBasicMaterial({
    color: '#ffffff',
    side: DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const makeMesh = (material) => {
    const mesh = new Mesh(geometry, material);
    mesh.layers.set(overlayLayer);
    group.add(mesh);
    return mesh;
  };
  const line = makeMesh(material),
    ticks = [makeMesh(material), makeMesh(material)];
  ticks.forEach((tick) => {
    tick.scale.set(0.009, 0.05, 1);
    tick.position.y = 0.02;
  });
  function label(width, worldWidth, color, align) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = 96;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.minFilter = LinearFilter;
    texture.generateMipmaps = false;
    const mesh = makeMesh(
      new MeshBasicMaterial({
        map: texture,
        transparent: true,
        side: DoubleSide,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    mesh.scale.set(worldWidth, 0.048, 1);
    mesh.position.y = -0.041;
    const context = canvas.getContext('2d');
    return {
      mesh,
      texture,
      draw(text, ink = color) {
        context.clearRect(0, 0, width, 96);
        context.font = `650 56px ${sans}`;
        context.fillStyle = ink;
        context.textAlign = align;
        context.textBaseline = 'middle';
        context.fillText(text, align === 'left' ? 0 : width, 48);
        texture.needsUpdate = true;
      },
    };
  }
  const distance = label(200, 0.1, '#ffffff', 'left');
  const ratio = label(448, 0.224, '#bcbcbc', 'right');
  distance.draw('0.5m');
  let active = false,
    surface = false,
    scale = 1,
    theme = 'dark';
  function setScale(value) {
    scale = value;
    const length = 0.5 * value;
    line.scale.set(length, 0.009, 1);
    line.position.x = -length / 2;
    ticks[1].position.x = -length;
    distance.mesh.position.x = -length + 0.1 / 2;
    ratio.mesh.position.x = -0.224 / 2;
    ratio.draw(msg.controls.scale(scaleText(value)), theme === 'light' ? '#5a7063' : '#bcbcbc');
    group.userData.length = length;
  }
  setScale(1);
  return {
    group,
    setScale,
    setTheme(value) {
      theme = value;
      material.color.set(value === 'light' ? '#3f5c4d' : '#ffffff');
      distance.draw('0.5m', value === 'light' ? '#3f5c4d' : '#ffffff');
      setScale(scale);
    },
    setActive(value) {
      active = value;
      group.visible = active && surface;
    },
    setSurface(model) {
      const table =
        model?.getObjectsByProperty('isMesh', true).find((mesh) => mesh.userData.worktable) ??
        model?.getObjectByName('geom_1');
      surface = !!table;
      if (table) {
        const edge = new Box3().setFromObject(table);
        const bounds = new Box3().setFromObject(table.parent);
        group.position.set(edge.min.x, edge.max.y + 0.008, bounds.min.z - 0.12);
      }
      group.visible = active && surface;
    },
    dispose() {
      group.removeFromParent();
      geometry.dispose();
      material.dispose();
      for (const label of [distance, ratio]) {
        label.texture.dispose();
        label.mesh.material.dispose();
      }
    },
  };
}
