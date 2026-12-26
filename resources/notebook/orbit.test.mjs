import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera } from 'three';
import { SceneOrbitControls } from '../../src/rendering/scene-orbit-controls.js';
import { motion } from '../../src/ui/lite-motion.js';

function orbit(t) {
  const canvas = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() });
  const camera = new PerspectiveCamera();
  camera.position.set(2, 2, 2);
  const controls = new SceneOrbitControls(camera, canvas);
  t.after(() => controls.dispose());
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.minPolarAngle = 0.08;
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  t.mock.method(motion, 'reduced', () => false);
  return controls;
}

test('Dragging beyond either pitch limit adds resistance and releases without flipping or drifting', (t) => {
  const controls = orbit(t);
  const radius = controls.getDistance();
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  for (const dir of [1, -1]) {
    const edge = dir > 0 ? controls.maxPolarAngle : controls.minPolarAngle;
    const first = controls.dragPitch(edge, dir * 0.1);
    const second = controls.dragPitch(first, dir * 0.1);
    assert.ok(Math.abs(second - first) < Math.abs(first - edge));
    assert.equal(controls.dragPitch(second, -dir * 0.01), second - dir * 0.01);
    controls._pointers.push(1);
    controls._rotateUp(-dir * 4);
    for (let i = 0; i < 100; ++i) controls.update();
    const held = controls.getPolarAngle();
    assert.ok(held > 0 && (held - edge) * dir > 0 && Math.abs(held - edge) <= 0.12001);
    controls._pointers.pop();
    controls.update();
    time += 120;
    controls.update();
    assert.ok((controls.getPolarAngle() - edge) * dir > 0);
    assert.ok(Math.abs(controls.getPolarAngle() - edge) < Math.abs(held - edge));
    time += 700;
    controls.update();
    assert.equal(controls.getPolarAngle(), edge);
    assert.equal(controls.rebound, null);
    assert.ok(Math.abs(controls.getDistance() - radius) < 1e-10);
  }
});

test('Reduced motion and programmatic camera changes use the original pitch limits', (t) => {
  const controls = orbit(t);
  motion.reduced = () => true;
  assert.equal(controls.dragPitch(1, 2), controls.maxPolarAngle);
  assert.equal(controls.dragPitch(1, -2), controls.minPolarAngle);
  controls.object.position.set(0, -2, 1);
  controls.update();
  assert.equal(controls.getPolarAngle(), controls.maxPolarAngle);
});
