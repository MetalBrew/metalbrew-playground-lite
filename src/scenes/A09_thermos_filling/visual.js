import {
  CircleGeometry, DataTexture, Group, LinearFilter, Mesh, MeshPhysicalMaterial, PlaneGeometry, Quaternion, RedFormat, Vector3,
} from 'three';
import { indicatorGlow } from '../../indicator-glow.js';
import { puddleHeight, puddleWidth } from './puddle.js';
import { waterFlow, waterMaterial } from './water-flow.js';
import { cableVisual } from './cable-visual.js';
import { bottleSteam } from './steam.js';

function tableWater() {
  const texture = new DataTexture(new Uint8Array(puddleWidth * puddleHeight), puddleWidth, puddleHeight, RedFormat);
  texture.minFilter = texture.magFilter = LinearFilter;
  const material = waterMaterial({
    alphaMap: texture, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  });
  const mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.name = 'thermos_table_water';
  mesh.visible = false;
  let version;
  return {
    mesh,
    update(puddle, desk) {
      mesh.visible = Boolean(puddle.pixels);
      if (!mesh.visible || puddle.version === version) return;
      version = puddle.version;
      const { x, y, z } = desk;
      mesh.position.set((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, z + .0007);
      mesh.scale.set(x[1] - x[0], y[1] - y[0], 1);
      texture.image.data.set(puddle.pixels);
      texture.needsUpdate = true;
    },
  };
}

export function initialize(scene, invalidate) {
  const root = scene.getObjectByName('mujoco');
  const cables = ['objects/hose', 'objects/heater_cord'].map(name => cableVisual(root, name)).filter(Boolean);
  const effects = new Group();
  root.add(effects);
  const flow = waterFlow();
  const table = tableWater();
  const steam = bottleSteam(root, invalidate);
  const surface = new Mesh(
    new CircleGeometry(.030, 36),
    new MeshPhysicalMaterial({ color: 0x62bed1, roughness: .14, metalness: .15, clearcoat: 1 }),
  );
  surface.name = 'thermos_water_surface';
  surface.visible = false;
  effects.add(table.mesh, ...flow.meshes, surface, steam.mesh);
  const flaskPosition = new Vector3();
  const flaskRotation = new Quaternion();
  let lamps;
  return ({ status, poses }) => {
    for (const updateCable of cables) updateCable(poses);
    const state = status?.thermos;
    if (!state) {
      for (const effect of effects.children) effect.castShadow = effect.receiveShadow = false;
      steam.update();
      lamps?.forEach((set) => set(false));
      return;
    }
    lamps ??= state.lamps.map((id) => indicatorGlow(scene.getObjectByName(`geom_${id}`)));
    lamps.forEach((set, index) => set(index === 0 ? state.flow > 0 : state.power));
    flow.update(state, status.time);
    table.update(state.puddle, state.desk);
    const i = state.flask * 7;
    flaskPosition.fromArray(poses, i);
    flaskRotation.set(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 3]);
    surface.visible = state.volume > 0 && !state.sealed && !state.covered;
    if (surface.visible) {
      surface.position.set(0, 0, state.surface).applyQuaternion(flaskRotation).add(flaskPosition);
      surface.quaternion.copy(flaskRotation);
      surface.scale.setScalar(state.surfaceRadius / .03);
    }
    steam.update(state, status.time, poses, flaskPosition, flaskRotation);
  };
}
