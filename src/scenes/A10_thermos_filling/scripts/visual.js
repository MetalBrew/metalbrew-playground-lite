import { CircleGeometry, Group, Mesh, MeshPhysicalMaterial, Quaternion, Vector3 } from 'three';
import { indicatorGlow } from '@lite/rendering/indicator-glow.js';
import { puddleVisual } from '@lite/shared/liquid/puddle-visual.js';
import { waterFlow } from '@lite/shared/liquid/flow-visual.js';
import { cableVisual } from './cable-visual.js';
import { bottleSteam } from './steam.js';

export function initialize({ root, nodes, invalidate }) {
  const cables = ['objects/hose', 'objects/heater_cord']
    .map((name) => cableVisual(root, name))
    .filter(Boolean);
  const effects = new Group();
  root.add(effects);
  const flow = waterFlow();
  const table = puddleVisual();
  const steam = bottleSteam(root, invalidate);
  const surface = new Mesh(
    new CircleGeometry(0.03, 36),
    new MeshPhysicalMaterial({ color: 0x62bed1, roughness: 0.14, metalness: 0.15, clearcoat: 1 }),
  );
  surface.name = 'thermos_water_surface';
  surface.visible = false;
  effects.add(table.mesh, ...flow.meshes, surface, steam.mesh);
  const flaskPosition = new Vector3();
  const flaskRotation = new Quaternion();
  let lamps;
  return ({ status, poses, reset }) => {
    if (reset) steam.reset();
    for (const updateCable of cables) updateCable(poses, nodes.visualBodies);
    const state = status?.thermos;
    if (!state) {
      for (const effect of effects.children) effect.castShadow = effect.receiveShadow = false;
      steam.update();
      lamps?.forEach((set) => set(false));
      return;
    }
    lamps ??= state.lamps.map((id) => indicatorGlow(nodes.geom(id)));
    lamps.forEach((set, index) => set(index === 0 ? state.flow > 0 : state.power));
    flow.update(state, status.time);
    table.update(state.puddle, state.desk, reset);
    const i = state.flask * 7;
    flaskPosition.fromArray(poses, i);
    flaskRotation.set(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 3]);
    surface.visible = state.volume > 0 && !state.sealed && !state.covered;
    if (surface.visible) {
      surface.position.set(0, 0, state.surface).applyQuaternion(flaskRotation).add(flaskPosition);
      surface.quaternion.copy(flaskRotation);
      surface.scale.setScalar(state.surfaceRadius / 0.03);
    }
    steam.update(state, status.time, poses, flaskPosition, flaskRotation, nodes.visualBodies);
  };
}
