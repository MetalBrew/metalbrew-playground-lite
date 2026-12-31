import { buildSet } from './sets.js';
import {
  Box3,
  Group,
  Vector3,
  BoxGeometry,
  SphereGeometry,
  TorusGeometry,
  CylinderGeometry,
  Mesh,
  MeshStandardMaterial,
} from 'three';

// The pitch pivot is off-centre. Measure the shell in the link's own frame,
// before attaching any props. A rotated mesh's local AABB overestimates the rim.
function mountCrown(head) {
  const bounds = new Box3(),
    point = new Vector3();
  for (const mesh of head.children) {
    if (!mesh.isMesh || mesh.userData.mujoco_geom == null) continue;
    const positions = mesh.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++)
      bounds.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrix));
  }
  if (bounds.isEmpty()) return;
  const crown = new Group();
  crown.name = 'crown';
  bounds.getCenter(crown.position);
  crown.position.z = bounds.max.z;
  head.add(crown);
  return crown;
}

export function decorate(visual, scene, style) {
  const root = visual.scene.getObjectByName('mujoco');
  const head = visual.bodies.find((item) => item?.userData.name === 'head_pitch_link');
  const crown = head && mountCrown(head);
  const set = style && buildSet(root, crown, style);
  const objects = scene.map((spec) => {
    const [x, y, z] = spec.size;
    const geometry =
      spec.shape === 'ring'
        ? new TorusGeometry(x, y, 12, 80)
        : spec.shape === 'ball'
          ? new SphereGeometry(x, 32, 20)
          : spec.shape === 'cylinder'
            ? new CylinderGeometry(x, y, z, 48).rotateX(Math.PI / 2)
            : new BoxGeometry(x, y, z);
    const mesh = new Mesh(
      geometry,
      new MeshStandardMaterial({ color: spec.color || '#b2b9c3', roughness: 0.55, metalness: 0.22 }),
    );
    mesh.position.fromArray(spec.position);
    mesh.rotation.set(...(spec.rotation || [0, 0, 0]));
    const body =
      spec.body === 'crown'
        ? crown
        : spec.body && visual.bodies.find((item) => item?.userData.name === spec.body);
    (body || root).add(mesh);
    return { mesh, spec };
  });
  return {
    tick: set?.tick,
    update(state) {
      set?.update(state);
      for (const { mesh, spec } of objects) {
        if (spec.when) mesh.visible = state[spec.when] === (spec.equals ?? true);
        if (spec.tint && /^#[0-9a-f]{6}$/i.test(state[spec.tint])) mesh.material.color.set(state[spec.tint]);
      }
    },
    dispose() {
      set?.dispose();
      crown?.removeFromParent();
      for (const { mesh } of objects) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
