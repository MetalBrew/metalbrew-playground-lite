import { msg } from '../locales/index.js';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { writeTarget } from '../teleop/target-pose.js';
import { teleopScale } from '../teleop/controls.js';
import { readMappingMode, saveMappingMode } from '../teleop/mapping-preference.js';

export const renderBasis = new Matrix4().makeRotationX(-Math.PI / 2);
const inverseRenderBasis = renderBasis.clone().invert();
const trackingBasis = new Matrix4().set(0, 0, -1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1);
const inverseTrackingBasis = trackingBasis.clone().invert();
const unit = new Vector3(1, 1, 1),
  up = new Vector3(0, 1, 0);

export function createMapping(send) {
  let meta, visual, head, eyeLocal, torso;
  let calibrated = false,
    enabled = false,
    mode = readMappingMode(),
    scale = 1;
  const robot = new Matrix4(),
    body = new Matrix4(),
    fixedBody = new Matrix4(),
    grip = new Matrix4(),
    input = new Matrix4(),
    result = new Matrix4();
  const position = new Vector3(),
    eyeWorld = new Vector3(),
    direction = new Vector3(),
    humanYaw = new Quaternion(),
    robotYaw = new Quaternion();
  const rotation = new Quaternion(),
    initialRotation = new Quaternion(),
    initialPosition = new Vector3();
  const viewRotation = new Quaternion();
  const sides = [0, 1].map(() => ({
    active: false,
    armed: false,
    reference: null,
    origin: new Matrix4(),
    offset: new Matrix4(),
    inverse: new Quaternion(),
    output: [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ],
  }));
  function eye() {
    return eyeWorld.copy(eyeLocal).applyMatrix4(head.matrixWorld);
  }
  function actual(side, matrix) {
    const body = visual.bodies[meta.render_bodies?.[meta.wrists[side]] ?? meta.wrists[side]];
    return matrix.multiplyMatrices(inverseRenderBasis, body.matrixWorld);
  }
  function stop() {
    enabled = false;
    for (const state of sides) {
      state.active = state.armed = false;
      state.reference = null;
    }
  }
  function calibrate(view) {
    stop();
    rotation.fromArray([view.orientation.x, view.orientation.y, view.orientation.z, view.orientation.w]);
    direction.set(0, 0, -1).applyQuaternion(rotation);
    humanYaw.setFromAxisAngle(up, Math.atan2(-direction.x, -direction.z));
    input.multiplyMatrices(inverseRenderBasis, torso.matrixWorld);
    robotYaw.setFromAxisAngle(direction.set(0, 0, 1), Math.atan2(input.elements[1], input.elements[0]));
    position.copy(eye()).applyMatrix4(inverseRenderBasis);
    position.z -= 0.35;
    robot.compose(position, robotYaw, unit);
    body.compose(position.set(view.position.x, view.position.y - 0.35, view.position.z), humanYaw, unit);
    fixedBody.copy(body).invert();
    input
      .copy(renderBasis)
      .multiply(new Matrix4().makeRotationFromQuaternion(robotYaw))
      .multiply(trackingBasis)
      .multiply(new Matrix4().makeRotationFromQuaternion(humanYaw).invert());
    viewRotation.setFromRotationMatrix(input);
    calibrated = true;
  }
  function start() {
    if (!calibrated) return;
    stop();
    enabled = true;
  }
  return {
    get enabled() {
      return enabled;
    },
    get calibrated() {
      return calibrated;
    },
    get mode() {
      return mode;
    },
    get scale() {
      return mode === 'relative' ? 1 : scale;
    },
    get rotation() {
      return viewRotation;
    },
    eye,
    configure(value, model) {
      stop();
      calibrated = false;
      meta = value;
      visual = model;
      head = model.bodies.find((body) => body?.userData.name === 'head_pitch_link');
      torso = model.bodies.find((body) => body?.userData.name === 'waist_pitch_link');
      if (!head || !torso) throw new Error(msg.webxr.reference);
      eyeLocal = new Vector3()
        .fromArray(meta.head_position)
        .applyMatrix4(renderBasis)
        .applyMatrix4(head.matrixWorld.clone().invert());
      sides.forEach((state, side) => state.offset.set(...meta.wrist_offsets.controllers[side].flat()));
    },
    calibrate,
    start,
    stop,
    setMode(value) {
      mode = value;
      saveMappingMode(mode);
      if (enabled) start();
    },
    setScale(value) {
      scale = teleopScale(value);
      if (enabled) start();
    },
    update(view, sources) {
      if (!calibrated) calibrate(view);
      if (!enabled) return;
      body
        .compose(position.set(view.position.x, view.position.y - 0.35, view.position.z), humanYaw, unit)
        .invert();
      for (let side = 0; side < 2; side++) {
        const state = sides[side],
          source = sources[side];
        const trigger = Math.max(0, Math.min(1, source.gamepad.buttons[0].value));
        grip.fromArray(source.pose.transform.matrix);
        input
          .copy(robot)
          .multiply(trackingBasis)
          .multiply(mode === 'relative' ? fixedBody : body)
          .multiply(grip)
          .multiply(inverseTrackingBasis);
        if (mode === 'relative') {
          const held = source.gamepad.buttons[1]?.value >= (state.active ? 0.35 : 0.55);
          if (!held) {
            state.active = false;
            state.armed = true;
          }
          if (held && state.armed && !state.active) {
            state.reference = input.clone();
            actual(side, state.origin);
            state.inverse.setFromRotationMatrix(input).invert();
            state.active = true;
          }
          if (!state.active) {
            send(side, null, trigger);
            continue;
          }
          position
            .setFromMatrixPosition(input)
            .sub(initialPosition.setFromMatrixPosition(state.reference))
            .add(initialPosition.setFromMatrixPosition(state.origin));
          rotation
            .setFromRotationMatrix(input)
            .multiply(state.inverse)
            .multiply(initialRotation.setFromRotationMatrix(state.origin));
          result.compose(position, rotation.normalize(), unit);
        } else {
          position
            .setFromMatrixPosition(input)
            .sub(initialPosition.setFromMatrixPosition(robot))
            .multiplyScalar(scale)
            .add(initialPosition);
          result.multiplyMatrices(input.setPosition(position), state.offset);
        }
        send(side, writeTarget(result, state.output), trigger);
      }
    },
  };
}
