import { Raycaster, Vector2, Vector3, Matrix4, Plane, Quaternion, Group, Mesh, SphereGeometry, CylinderGeometry, MeshStandardMaterial } from 'three';

export function initialTarget(meta, frame) {
    const body = frame.poses;
    const b = meta.render_bodies.indexOf(meta.site_bodies[meta.sites.right_hand_site]);
    const xyz = new Vector3().fromArray(body, b * 7);
    const quat = new Quaternion(body[b * 7 + 4], body[b * 7 + 5], body[b * 7 + 6], body[b * 7 + 3]);
    const local = new Vector3(...meta.site_positions[meta.sites.right_hand_site]).applyQuaternion(quat).add(xyz);
    const siteRotation = new Quaternion(...meta.site_quaternions[meta.sites.right_hand_site].slice(1), meta.site_quaternions[meta.sites.right_hand_site][0]);
    const matrix = new Matrix4().makeRotationFromQuaternion(quat.multiply(siteRotation)); matrix.setPosition(local);
    const e = matrix.elements;
    return [[e[0], e[4], e[8], e[12]], [e[1], e[5], e[9], e[13]], [e[2], e[6], e[10], e[14]], [0, 0, 0, 1]];
  }

export function createForceInput(stage, getVisual, send) {
  const canvas = stage.renderer.domElement, ray = new Raycaster(), pointer = new Vector2(), plane = new Plane();
  const basis = new Matrix4().makeRotationX(Math.PI / 2), slime = new Group();
  const material = new MeshStandardMaterial({ color: '#14dbac', emissive: '#007b61', roughness: 0.28, metalness: 0.05, transparent: true, opacity: 0.88, depthWrite: false });
  const sphere = new SphereGeometry(0.011, 20, 14), cylinder = new CylinderGeometry(1, 1, 1, 20, 20, true);
  const original = cylinder.attributes.position.array.slice();
  const anchor = new Mesh(sphere, material), cursorBall = new Mesh(sphere, material), tether = new Mesh(cylinder, material);
  slime.add(anchor, cursorBall, tether); slime.traverse((o) => o.layers.set(1)); slime.visible = false; stage.scene.add(slime);
  let enabled = false, strength = 1, drag = null, captured = null, cursor = new Vector3();
  const api = { value: null, get enabled() { return enabled; }, set enabled(v) { enabled = v; if (!v) cancel(); }, set strength(value) { strength = value; update(); }, cancel, update, dispose() {
    cancel(); canvas.removeEventListener('pointerdown', down, true); canvas.removeEventListener('pointermove', hover); canvas.removeEventListener('pointerleave', leave);
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('blur', cancel); canvas.removeEventListener('pointercancel', cancel);
    slime.removeFromParent(); sphere.dispose(); cylinder.dispose(); material.dispose();
  } };
  function pointerRay(event) { const box = canvas.getBoundingClientRect(); pointer.set(2 * (event.clientX - box.left) / box.width - 1, 1 - 2 * (event.clientY - box.top) / box.height); ray.setFromCamera(pointer, stage.camera); }
  function pick(event) {
    if (!getVisual()) return null;
    pointerRay(event);
    for (const hit of ray.intersectObject(getVisual().scene, true)) {
      if (hit.object.isInstancedMesh) continue;
      let body = hit.object; while (body && !/^body_/.test(body.name)) body = body.parent;
      if (body?.userData.name?.startsWith('right_')) return { hit, body };
    }
    return null;
  }
  function hover(event) {
    if (!enabled || drag || event.buttons) return;
    const selected = pick(event);
    if (!selected) { slime.visible = false; stage.invalidate(); return; }
    anchor.position.copy(selected.hit.point); cursorBall.visible = tether.visible = false; slime.visible = true; stage.invalidate();
  }
  function leave() { if (!drag) { slime.visible = false; stage.invalidate(); } }
  function down(event) {
    if (!enabled || event.button !== 0 || !stage.controls.enabled) return;
    const selected = pick(event); if (!selected) return;
    event.stopImmediatePropagation(); event.preventDefault();
    const { hit, body } = selected;
    drag = { body: Number(body.name.slice(5)), local: body.worldToLocal(hit.point.clone()), object: body };
    cursor.copy(hit.point);
    plane.setFromNormalAndCoplanarPoint(stage.camera.getWorldDirection(new Vector3()), hit.point);
    stage.controls.enabled = false; canvas.setPointerCapture(event.pointerId); captured = event.pointerId;
    update();
  }
  function move(event) {
    if (!drag) return;
    pointerRay(event); ray.ray.intersectPlane(plane, cursor); update();
  }
  function update() {
    if (!drag) return;
    const point = drag.object.localToWorld(drag.local.clone());
    const delta = cursor.clone().sub(point), distance = delta.length();
    api.value = { body: drag.body, point: point.clone().applyMatrix4(basis).toArray(), target: cursor.clone().applyMatrix4(basis).toArray(), stiffness: 350 * strength, limit: 90 * strength }; send(api.value);
    anchor.position.copy(point); cursorBall.position.copy(cursor); cursorBall.visible = true;
    const neck = Math.max(0.12, 1 - distance / 0.25), positions = cylinder.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const y = original[i * 3 + 1];
      const radius = 0.009 * (neck + (1 - neck) * Math.pow(Math.abs(y * 2), 2.5));
      positions.setXYZ(i, original[i * 3] * radius, y * distance, original[i * 3 + 2] * radius);
    }
    positions.needsUpdate = true; cylinder.computeVertexNormals();
    tether.position.copy(point).add(cursor).multiplyScalar(0.5);
    if (distance > 0.0001) tether.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), delta.normalize());
    tether.visible = distance > 0.002; tether.frustumCulled = false; slime.visible = true; stage.invalidate();
  }
  function up() { if (drag) cancel(); }
  function cancel() {
    drag = null; api.value = null; send(null); slime.visible = false;
    if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
    captured = null; stage.controls.enabled = true; stage.invalidate();
  }
  canvas.addEventListener('pointerdown', down, true); canvas.addEventListener('pointermove', hover); canvas.addEventListener('pointerleave', leave);
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('blur', cancel); canvas.addEventListener('pointercancel', cancel);
  return api;
}
