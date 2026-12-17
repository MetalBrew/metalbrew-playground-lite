import {
  Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial,
  Quaternion, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import { overlayLayer } from '../../rendering/render-state.js';

export const forceScale = { metresPerNewton: 0.03, maxNormalForce: 2, low: '#ffbe49', high: '#ea354b' };
const cold = new Color(forceScale.low), hot = new Color(forceScale.high);
const up = new Vector3(0, 1, 0);

function surfaceMaterial() {
  return new ShaderMaterial({
    uniforms: { origin: { value: new Vector3() }, outward: { value: new Vector3() }, ink: { value: new Color() } },
    vertexShader: `
      varying vec3 worldPosition, worldNormal;
      void main() {
        vec4 p = modelMatrix * vec4(position, 1.0);
        worldPosition = p.xyz;
        worldNormal = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * viewMatrix * p;
      }`,
    fragmentShader: `
      uniform vec3 origin, outward, ink;
      varying vec3 worldPosition, worldNormal;
      void main() {
        float d = distance(worldPosition, origin);
        if (d >= 0.009 || dot(normalize(worldNormal), outward) < -0.1) discard;
        float strength = 1.0 - smoothstep(0.003, 0.009, d);
        gl_FragColor = vec4(ink, 0.85 * strength);
        #include <colorspace_fragment>
      }`,
    side: DoubleSide, transparent: true, forceSinglePass: true, depthTest: false, depthWrite: false, toneMapped: false,
  });
}

export function createContactOverlay(visual) {
  const group = new Group();
  group.name = 'HandContactForces';
  group.matrixAutoUpdate = false;
  visual.scene.add(group);
  const cylinder = new CylinderGeometry(1, 1, 1, 9);
  const cone = new ConeGeometry(1, 1, 12);
  const sphere = new SphereGeometry(1, 12, 8);
  const material = (color) => new MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  const blue = material('#228cff'), outline = material('#153964'), white = material('#fffdfa');
  const sourceMeshes = new Map(), markers = [];
  const origin = new Vector3(), direction = new Vector3(), rotation = new Quaternion();

  function mesh(geometry, material, order) {
    const object = new Mesh(geometry, material);
    object.renderOrder = order;
    object.layers.set(overlayLayer);
    group.add(object);
    return object;
  }

  function createMarker() {
    const shell = surfaceMaterial();
    const shafts = [mesh(cylinder, outline, 2), mesh(cylinder, blue, 3)];
    const tips = [mesh(cone, outline, 2), mesh(cone, blue, 3)];
    const dots = [mesh(sphere, outline, 4), mesh(sphere, white, 5)];
    const patches = [];
    function hide() {
      for (const objects of [shafts, tips, dots, patches]) for (const object of objects) object.visible = false;
    }

    function update(contact) {
      origin.fromArray(contact.position);
      const magnitude = direction.fromArray(contact.force).length();
      if (!magnitude) { hide(); return; }
      direction.divideScalar(magnitude);
      const length = forceScale.metresPerNewton * magnitude;
      const head = Math.min(length * 0.42, 0.012);
      const shaft = length - head;
      rotation.setFromUnitVectors(up, direction);
      shafts.forEach((object, i) => {
        const radius = Math.min(i ? 0.0017 : 0.0024, length * 0.065);
        object.visible = true;
        object.quaternion.copy(rotation);
        object.scale.set(radius, shaft, radius);
        object.position.copy(origin).addScaledVector(direction, shaft * 0.5);
      });
      tips.forEach((object, i) => {
        const radius = head * (i ? 0.34 : 0.44);
        object.visible = true;
        object.quaternion.copy(rotation);
        object.scale.set(radius, head, radius);
        object.position.copy(origin).addScaledVector(direction, shaft + head * 0.5);
      });
      dots.forEach((object, i) => {
        object.visible = true;
        object.position.copy(origin);
        object.scale.setScalar(i ? 0.0016 : 0.0025);
      });
      shell.uniforms.origin.value.copy(origin);
      shell.uniforms.outward.value.fromArray(contact.normal).negate();
      shell.uniforms.ink.value.copy(cold).lerp(hot, Math.min(1, contact.normalForce / forceScale.maxNormalForce));
      if (!sourceMeshes.has(contact.surface)) {
        const node = visual.scene.getObjectByName(contact.surface);
        sourceMeshes.set(contact.surface, node?.children.filter((object) => object.isMesh) ?? []);
      }
      const parts = sourceMeshes.get(contact.surface);
      parts.forEach((source, i) => {
        const patch = patches[i] ??= mesh(source.geometry, shell, 1);
        patch.visible = true;
        patch.geometry = source.geometry;
        patch.matrixAutoUpdate = false;
        patch.matrix.copy(source.matrixWorld);
        patch.matrixWorldNeedsUpdate = true;
      });
      for (let i = parts.length; i < patches.length; i++) patches[i].visible = false;
    }
    return { update, hide, shell };
  }

  function update(hand) {
    const { contacts } = hand;
    group.visible = Boolean(contacts.length);
    if (!group.visible) return;
    group.matrix.copy(visual.scene.matrixWorld).invert();
    group.matrixWorldNeedsUpdate = true;
    contacts.forEach((contact, i) => (markers[i] ??= createMarker()).update(contact));
    for (let i = contacts.length; i < markers.length; i++) markers[i].hide();
  }

  function dispose() {
    group.removeFromParent();
    for (const marker of markers) marker.shell.dispose();
    for (const item of [cylinder, cone, sphere, blue, outline, white]) item.dispose();
  }
  return { update, dispose };
}
