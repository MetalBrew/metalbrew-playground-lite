import { createMuJoCoDrag } from '../../mujoco-drag.js';
import { createRoboCoordinates } from '../../roboapi/coordinates.js';

const side = 1, interval = 1 / 30, settleLimit = .35, settleDistance = .0025, settleRotation = Math.cos(Math.PI / 120);

export function initialize(runtime) {
  const ids = runtime.meta.objects;
  const mj = self.mj;
  const isGripper = (i) => /^right\/.*_finger_collision$/.test(mj.mj_id2name(runtime.model, 5, i) || '');
  const fingers = new Set(Array.from({ length: runtime.model.ngeom }, (_, i) => i).filter(isGripper));
  const basket = runtime.meta.roboapi.basketBody;
  const drag = createMuJoCoDrag(mj, runtime.model, runtime.data, { planar: true });
  runtime.robo = { run: null, result: null, ids, basket, fingers, drag, dragOutput: new mj.DoubleBuffer(runtime.model.nv), coordinates: createRoboCoordinates(runtime.meta.roboapi.calibration) };
}

function wrist(runtime, arm = side) {
  const { data, meta } = runtime, id = meta.wrists[arm];
  const position = Array.from(data.xpos.slice(id * 3, id * 3 + 3));
  const [w, x, y, z] = data.xquat.slice(id * 4, id * 4 + 4);
  return { position, quaternion: [x, y, z, w] };
}

function hold(runtime) {
  const { data, meta } = runtime;
  runtime.revision++;
  runtime.dirty = false;
  meta.controlled_q.forEach((id, i) => { runtime.target[i] = data.qpos[id]; });
  meta.wrists.forEach((body, arm) => {
    runtime.targets[arm] = [0, 1, 2].map((i) => [...data.xmat.slice(body * 9 + i * 3, body * 9 + i * 3 + 3), data.xpos[body * 3 + i]]).concat([[0, 0, 0, 1]]);
    runtime.hands[arm] = meta.hand_q[arm].map((id) => data.qpos[id]);
  });
}

function finish(runtime, reason, completed = false) {
  const state = runtime.robo, run = state.run;
  if (!run) return;
  state.result = { id: run.id, executedSteps: run.index, status: completed ? 'completed' : 'interrupted', reason, target: run.last?.position.toArray() };
  state.run = null;
  if (!completed) hold(runtime);
}

function clearDrag({ robo, data }) {
  if (!robo.drag.active) return;
  robo.drag.set(null);
  data.qfrc_applied.fill(0);
}

export function input(runtime, { type, value }) {
  if (type !== 'drag') return;
  const { robo } = runtime;
  if (!value || robo.run) { clearDrag(runtime); return; }
  const { body, target, point } = value, movingBasket = body === robo.basket;
  if ((!movingBasket && !robo.ids.includes(body)) || ![target, point].every((v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))) return;
  robo.drag.set({ body, target, point, stiffness: 22, limit: movingBasket ? .92 : .73 });
}

export function beforeStep({ robo, data }) {
  if (!robo.drag.active) return;
  const output = robo.dragOutput.GetView();
  output.fill(0); robo.drag.apply(robo.dragOutput);
  data.qfrc_applied.set(output);
}

export function dispose({ robo }) {
  robo?.drag.dispose();
  robo?.dragOutput.delete();
}

export function reset(runtime, objectsOnly) {
  const { robo, model, data, meta } = runtime;
  clearDrag(runtime);
  if (objectsOnly) {
    const joint = model.body_jntadr[robo.basket], q = model.jnt_qposadr[joint], v = model.jnt_dofadr[joint];
    data.qpos.set(meta.initial.qpos.slice(q, q + 7), q);
    data.qvel.fill(0, v, v + 6);
  }
  robo.run = null;
  robo.result = null;
}

export function message(runtime, value) {
  const state = runtime.robo;
  if (value.type === 'robo-observe') return true;
  if (value.type === 'robo-stop') { clearDrag(runtime); finish(runtime, 'stopped'); hold(runtime); return true; }
  if (value.type !== 'robo-play' || state.run) return false;
  clearDrag(runtime);
  const start = wrist(runtime);
  state.result = null;
  state.run = { id: value.block, actions: value.actions.map(state.coordinates.toWrist), index: 0, last: null, start, at: runtime.data.time };
  return true;
}

export function control(runtime) {
  const state = runtime.robo, run = state.run, time = runtime.data.time;
  if (!run || time + 1e-8 < run.at) return false;
  self.mj.mj_kinematics(runtime.model, runtime.data);
  const measured = wrist(runtime);
  if (run.last) {
    const { position, quaternion } = run.last, [x, y, z] = measured.position, [qx, qy, qz, qw] = measured.quaternion;
    const error = Math.hypot(position.x - x, position.y - y, position.z - z);
    if (error > .09) { finish(runtime, 'tracking-error'); return false; }
    if (run.index === run.actions.length) {
      const alignment = Math.abs(quaternion.x * qx + quaternion.y * qy + quaternion.z * qz + quaternion.w * qw);
      if (time >= run.deadline || time >= run.gripperReady && error <= settleDistance && alignment >= settleRotation) finish(runtime, 'played', true);
      return false;
    }
  }
  const candidate = run.actions[run.index], { x, y, z } = candidate.position;
  const previous = run.last?.position ?? { x: run.start.position[0], y: run.start.position[1], z: run.start.position[2] };
  const distance = candidate.position.distanceTo(previous);
  if (x < .20 || x > .55 || y < -.50 || y > .13 || z < .82 || z > 1.31 || distance > .09) {
    finish(runtime, `workspace-or-step ${[x, y, z, distance].map((v) => v.toFixed(3)).join(',')}`); return false;
  }
  runtime.targets[side] = candidate.target;
  runtime.hands[side] = [candidate.close];
  run.last = candidate;
  run.index++;
  run.at = time + interval;
  if (run.index === run.actions.length) {
    const { meta, data } = runtime;
    const travel = Math.abs(candidate.close - data.qpos[meta.hand_q[side][0]]);
    run.gripperReady = run.at + travel / meta.hand_speeds[side];
    run.deadline = time + settleLimit;
  }
  return true;
}

export function snapshot(runtime) {
  const { data, meta, robo } = runtime;
  const feedback = wrist(runtime);
  const state = robo.coordinates.fromWrist(feedback.position, feedback.quaternion, data.qpos[meta.hand_q[side][0]]);
  const objects = robo.ids.map((body) => Array.from(data.xpos.slice(body * 3, body * 3 + 3)));
  const held = robo.ids.map(() => false), contacts = data.contact;
  try {
    for (let i = 0; i < data.ncon; i++) {
      const contact = contacts.get(i);
      try {
        if (contact.geom1 < 0 || contact.geom2 < 0 || contact.dist > .002) continue;
        const other = robo.fingers.has(contact.geom1) ? contact.geom2 : robo.fingers.has(contact.geom2) ? contact.geom1 : -1;
        const index = other >= 0 ? robo.ids.indexOf(runtime.model.geom_bodyid[other]) : -1;
        if (index >= 0) held[index] = true;
      } finally { contact.delete(); }
    }
  } finally { contacts.delete(); }
  const settled = robo.ids.map((body) => {
    const adr = runtime.model.body_dofadr[body];
    return Math.hypot(...data.qvel.slice(adr, adr + 3)) < .012 && Math.hypot(...data.qvel.slice(adr + 3, adr + 6)) < .5;
  });
  const footprints = robo.ids.map((body, i) => {
    const span = meta.roboapi?.objects[i]?.span ?? [.04, .04, .04];
    const rot = data.xmat.slice(body * 9, body * 9 + 6);
    return [0, 1].map((row) => span.reduce((sum, size, column) => sum + .5 * size * Math.abs(rot[row * 3 + column]), 0));
  });
  const body = robo.basket;
  const basket = { center: [0, 1, 2].map((axis) => data.xpos[body * 3 + axis] + .006 * data.xmat[body * 9 + axis * 3 + 2]), upright: data.xmat[body * 9 + 8] > .98 };
  return { roboapi: { ...feedback, state, basket, objects, held, settled, footprints, result: robo.result, steps: robo.run?.index ?? 0 } };
}
