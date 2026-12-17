import { waterFlow } from '../shared/liquid/flow-visual.js';
import { liquidSurface } from '../shared/liquid/surface-visual.js';

export function initialize(scene) {
  const color = 0x713913;
  const flow = waterFlow({ color, opacity: .97 });
  const surface = liquidSurface([[.026, .005], [.032, .075]], { color });
  scene.getObjectByName('mujoco').add(...flow.meshes);
  return ({ status }) => {
    if (!status?.drink) return;
    const { cup, ml, pouring, outlet: [x, y, z] } = status.drink;
    if (!surface.mesh.parent) scene.getObjectByName(`body_${cup}`).add(surface.mesh);
    const level = .005 + ml * .00043;
    surface.update([0, 0, 1, level], ml);
    const jet = pouring ? [x, y, z, .003, x, y, z - .08, .0023, x, y, z - .185 + level, .002] : [];
    flow.update({ jet, packets: [] }, status.time);
  };
}
