import {
  CircleGeometry, Group, Mesh, MeshPhysicalMaterial, Quaternion, Vector3,
} from 'three';
import { indicatorGlow } from '../../rendering/indicator-glow.js';
import { puddleVisual } from '../shared/liquid/puddle-visual.js';
import { waterFlow } from '../shared/liquid/flow-visual.js';
import { cableVisual } from './cable-visual.js';
import { bottleSteam } from './steam.js';

export function initialize(scene, invalidate) {
  const root = scene.getObjectByName('mujoco');
  const cables = ['objects/hose', 'objects/heater_cord'].map(name => cableVisual(root, name)).filter(Boolean);
  const effects = new Group();
  root.add(effects);
  const flow = waterFlow();
  const table = puddleVisual();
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
