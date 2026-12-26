import {
  Raycaster,
  Vector2,
  Vector3,
  Matrix4,
  Plane,
  Group,
  Mesh,
  SphereGeometry,
  CylinderGeometry,
  MeshStandardMaterial,
} from 'three';

export function createForceInput(
  stage,
  getVisual,
  send,
  {
    bodyId = (body) => Number(body.name.slice(5)),
    allows = (body) => body.userData.name?.startsWith('right_'),
    objects,
    planar = false,
    fixtures = [],
  } = {},
) {
  const canvas = stage.renderer.domElement,
    ray = new Raycaster(),
    pointer = new Vector2(),
    plane = new Plane();
  const basis = new Matrix4().makeRotationX(Math.PI / 2),
    slime = new Group();
  const material = new MeshStandardMaterial({
    color: '#14dbac',
    emissive: '#007b61',
    roughness: 0.28,
    metalness: 0.05,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const sphere = new SphereGeometry(0.011, 20, 14),
    cylinder = new CylinderGeometry(1, 1, 1, 20, 20, true);
  const original = cylinder.attributes.position.array.slice();
  const anchor = new Mesh(sphere, material),
    cursorBall = new Mesh(sphere, material),
    tether = new Mesh(cylinder, material);
  slime.add(anchor, cursorBall, tether);
  slime.traverse((o) => o.layers.set(1));
  slime.visible = false;
  stage.scene.add(slime);
  let enabled = false,
    strength = 1,
    drag = null,
    captured = null,
    cursor = new Vector3();
  const api = {
    value: null,
    get enabled() {
      return enabled;
    },
    set enabled(v) {
      enabled = v;
      if (!v) cancel();
    },
    set strength(value) {
      strength = value;
      update();
    },
    cancel,
    update,
    dispose() {
      cancel();
      objects?.dispose();
      canvas.removeEventListener('pointerdown', down, true);
      canvas.removeEventListener('pointermove', hover);
      canvas.removeEventListener('pointerleave', leave);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('blur', cancel);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('lostpointercapture', up);
      slime.removeFromParent();
      sphere.dispose();
      cylinder.dispose();
      material.dispose();
    },
  };
  function pointerRay(event) {
    const box = canvas.getBoundingClientRect();
    pointer.set(
      (2 * (event.clientX - box.left)) / box.width - 1,
      1 - (2 * (event.clientY - box.top)) / box.height,
    );
    ray.setFromCamera(pointer, stage.camera);
  }
  function pick(event) {
    if (!getVisual()) return null;
    pointerRay(event);
    for (const hit of ray.intersectObject(getVisual().scene, true)) {
      if (hit.object.isInstancedMesh) continue;
      let body = hit.object;
      while (body && !/^body_/.test(body.name)) body = body.parent;
      if (body) {
        const id = bodyId(body);
        const object = body.visible && objects?.target(id);
        const movable = allows(body, id);
        if (object || movable) return { hit, body, object, movable };
      }
      if (planar && hit.object.visible) break;
    }
    return null;
  }
  function hover(event) {
    if (!enabled || drag || event.buttons || event.pointerType === 'touch') return;
    const selected = pick(event);
    objects?.hover(selected?.object);
    if (!selected || selected.object) {
      slime.visible = false;
      stage.invalidate();
      return;
    }
    anchor.position.copy(selected.hit.point);
    cursorBall.visible = tether.visible = false;
    slime.visible = true;
    stage.invalidate();
  }
  function leave() {
    objects?.hover(null);
    if (!drag) {
      slime.visible = false;
      stage.invalidate();
    }
  }
  function down(event) {
    if (
      !enabled ||
      event.button !== 0 ||
      !stage.controls.enabled ||
      (event.pointerType === 'touch' && !event.isPrimary)
    )
      return;
    const selected = pick(event);
    objects?.hover(null);
    if (!selected?.object) objects?.select(null);
    if (!selected) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const { hit, body } = selected;
    drag = { body: bodyId(body), local: body.worldToLocal(hit.point.clone()), object: body };
    if (selected.object)
      drag.pending = { x: event.clientX, y: event.clientY, target: selected.object, movable: selected.movable };
    const fixture = fixtures.includes(drag.body);
    if (fixture && event.shiftKey) drag.rotateFrom = event.clientX;
    cursor.copy(hit.point);
    plane.setFromNormalAndCoplanarPoint(
      planar || fixture ? new Vector3(0, 1, 0) : stage.camera.getWorldDirection(new Vector3()),
      hit.point,
    );
    stage.controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    captured = event.pointerId;
    update();
  }
  function move(event) {
    if (!drag || event.pointerId !== captured) return;
    if (drag.pending) {
      const { x, y, movable } = drag.pending;
      if (Math.hypot(event.clientX - x, event.clientY - y) < 5) return;
      objects.select(null);
      if (!movable) return cancel();
      drag.pending = null;
    }
    if (drag.rotateFrom != null) drag.rotate = (event.clientX - drag.rotateFrom) * 0.005;
    pointerRay(event);
    ray.ray.intersectPlane(plane, cursor);
    update();
  }
  function update() {
    if (!drag || drag.pending) return;
    const point = drag.object.localToWorld(drag.local.clone());
    const delta = cursor.clone().sub(point),
      distance = delta.length();
    api.value = {
      body: drag.body,
      rotate: drag.rotate,
      point: point.clone().applyMatrix4(basis).toArray(),
      target: cursor.clone().applyMatrix4(basis).toArray(),
      stiffness: 350 * strength,
      limit: 90 * strength,
    };
    send(api.value);
    anchor.position.copy(point);
    cursorBall.position.copy(cursor);
    cursorBall.visible = true;
    const neck = Math.max(0.12, 1 - distance / 0.25),
      positions = cylinder.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const y = original[i * 3 + 1];
      const radius = 0.009 * (neck + (1 - neck) * Math.pow(Math.abs(y * 2), 2.5));
      positions.setXYZ(i, original[i * 3] * radius, y * distance, original[i * 3 + 2] * radius);
    }
    positions.needsUpdate = true;
    cylinder.computeVertexNormals();
    tether.position.copy(point).add(cursor).multiplyScalar(0.5);
    if (distance > 0.0001) tether.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), delta.normalize());
    tether.visible = distance > 0.002;
    tether.frustumCulled = false;
    slime.visible = true;
    stage.invalidate();
  }
  function up(event) {
    if (event.pointerId !== captured) return;
    const target = drag.pending?.target;
    cancel();
    if (target && event.type === 'pointerup') objects.select(target);
  }
  function cancel() {
    objects?.hover(null);
    if (api.value) send(null);
    drag = null;
    api.value = null;
    slime.visible = false;
    const pointerId = captured;
    captured = null;
    stage.invalidate();
    if (pointerId !== null) {
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      stage.controls.enabled = true;
    }
  }
  canvas.addEventListener('pointerdown', down, true);
  canvas.addEventListener('pointermove', hover);
  canvas.addEventListener('pointerleave', leave);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('blur', cancel);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('lostpointercapture', up);
  return api;
}
