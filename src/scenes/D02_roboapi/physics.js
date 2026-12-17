import { msg } from '../../locales/index.js';
import { createMuJoCoDrag } from '../../simulation/mujoco-drag.js';
import { createRoboCoordinates } from './coordinates.js';
import { compileCondition } from './tasks.js';

const side = 1, interval = 1 / 30;

export function initialize(runtime) {
  const { model, meta } = runtime, ids = meta.objects;
  const mj = self.mj;
  const isGripper = (i) => /^right\/.*_finger_collision$/.test(mj.mj_id2name(model, 5, i) || '');
  const fingers = new Set(Array.from({ length: model.ngeom }, (_, i) => i).filter(isGripper));
  const basket = meta.roboapi.basketBody;
  const basketFloor = mj.mj_name2id(model, 5, 'objects/basket_floor');
  const tabletop = mj.mj_name2id(model, 5, 'objects/tabletop');
  const objects = new Map(ids.map((body, index) => {
    const start = model.body_geomadr[body], count = model.body_geomnum[body];
    const geom = Array.from({ length: count }, (_, i) => start + i).find((i) => model.geom_contype[i]);
    if (geom === undefined) throw new Error(msg.roboapi.geometryMissing);
    const [x, y, z, hx, hy, hz] = model.geom_aabb.subarray(6 * geom, 6 * geom + 6);
    return [body, { id: meta.roboapi.objects[index].name, geom, center: [x, y, z], half: [hx, hy, hz] }];
  }));
  const supports = Array.from(model.geom_bodyid, (body) => objects.get(body)?.id);
  supports[tabletop] = 'table';
  supports[basketFloor] = 'basket';
  const { outerRadius, height } = meta.roboapi.zones.basket;
  const floorZ = model.geom_pos[3 * basketFloor + 2] + model.geom_size[3 * basketFloor + 1];
  objects.set(basket, { id: 'basket', center: [0, 0, height / 2], half: [outerRadius, outerRadius, height / 2], originZ: floorZ });
  const drag = createMuJoCoDrag(mj, model, runtime.data, { planar: true });
  const actuator = meta.hand_a[side][0];
  const range = model.actuator_ctrlrange.subarray(2 * actuator, 2 * actuator + 2);
  runtime.robo = { run: null, judge: null, judgeError: null, ids, basket, objects, supports, fingers, drag,
    dragOutput: new mj.DoubleBuffer(model.nv), coordinates: createRoboCoordinates(meta.roboapi.calibration, range) };
}

function worldBounds(position, rotation, center, half) {
  return { center: [0, 1, 2].map((axis) => position[axis] + center.reduce((offset, value, i) => offset + value * rotation[axis * 3 + i], 0)), half, rotation };
}

function wrist(runtime) {
  const { data, meta } = runtime, id = meta.wrists[side];
  const position = Array.from(data.xpos.subarray(id * 3, id * 3 + 3));
  const [w, x, y, z] = data.xquat.subarray(id * 4, id * 4 + 4);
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
  state.run = null;
  if (!completed) hold(runtime);
  self.postMessage({ type: 'robo-play', id: run.id, result: {
    executedSteps: run.index, status: completed ? 'completed' : 'interrupted', reason, matched: state.judge?.matched ?? false,
  } });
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
  if (robo.run) finish(runtime, 'reset');
  robo.judge = null;
  robo.judgeError = null;
}

export function message(runtime, value) {
  const state = runtime.robo;
  if (value.type === 'robo-observe') return true;
  if (value.type === 'robo-judge') {
    state.judge = null;
    state.judgeError = null;
    try {
      const { update } = compileCondition(value.rule, runtime.meta.roboapi, value.initial);
      state.judge = { update, active: false, matched: false };
    } catch (error) { state.judgeError = error.message; }
    return true;
  }
  if (value.type === 'robo-stop') {
    state.judge = null;
    state.judgeError = null;
    clearDrag(runtime);
    if (state.run) finish(runtime, 'stopped');
    else hold(runtime);
    return true;
  }
  if (value.type !== 'robo-play' || state.run) return false;
  clearDrag(runtime);
  state.run = { id: value.id, actions: value.actions.map(state.coordinates.toWrist), index: 0, at: runtime.data.time };
  if (state.judge?.matched) finish(runtime, 'condition-met');
  else if (state.judge) state.judge.active = true;
  return false;
}

export function control(runtime) {
  const state = runtime.robo, { run, judge } = state, time = runtime.data.time;
  if (judge?.active && !judge.matched) {
    self.mj.mj_kinematics(runtime.model, runtime.data);
    if (judge.update({ entities: readEntities(runtime) }, time)) {
      judge.matched = true;
      if (run) finish(runtime, 'condition-met');
      else hold(runtime);
      return false;
    }
  }
  if (!run || time + 1e-8 < run.at) return false;
  if (run.index === run.actions.length) {
    finish(runtime, 'played', true);
    return false;
  }
  const candidate = run.actions[run.index++];
  runtime.targets[side] = candidate.target;
  runtime.hands[side] = [candidate.close];
  run.at = time + interval;
  return true;
}

function readEntities({ data, model, robo }) {
  const entities = Object.fromEntries(Array.from(robo.objects, ([body, { id, geom, center, half, originZ }]) => {
    const origin = data.xpos.subarray(body * 3, body * 3 + 3);
    const rotation = Array.from(data.xmat.subarray(body * 9, body * 9 + 9));
    const position = Array.from(origin, (value, axis) => value + (originZ ?? 0) * rotation[axis * 3 + 2]);
    const bounds = geom === undefined ? worldBounds(origin, rotation, center, half) :
      worldBounds(data.geom_xpos.subarray(geom * 3, geom * 3 + 3), Array.from(data.geom_xmat.subarray(geom * 9, geom * 9 + 9)), center, half);
    const adr = model.body_dofadr[body];
    const linearSpeed = Math.hypot(...data.qvel.subarray(adr, adr + 3));
    const angularSpeed = Math.hypot(...data.qvel.subarray(adr + 3, adr + 6));
    return [id, { position, rotation, bounds, support: [], gripperContact: false, linearSpeed, angularSpeed }];
  }));
  const contacts = data.contact;
  try {
    for (let i = 0; i < data.ncon; i++) {
      const contact = contacts.get(i);
      try {
        const { geom1, geom2 } = contact;
        if (geom1 < 0 || geom2 < 0 || contact.dist > .002) continue;
        const first = robo.objects.get(model.geom_bodyid[geom1])?.id;
        const second = robo.objects.get(model.geom_bodyid[geom2])?.id;
        if (!first && !second) continue;
        if (first && robo.fingers.has(geom2)) entities[first].gripperContact = true;
        if (second && robo.fingers.has(geom1)) entities[second].gripperContact = true;
        const upward = contact.frame[2];
        if (contact.efc_address < 0 || Math.abs(upward) <= .95) continue;
        const ascending = upward > 0;
        const support = robo.supports[ascending ? geom1 : geom2], supported = ascending ? second : first;
        if (support && supported && support !== supported && !entities[supported].support.includes(support)) {
          entities[supported].support.push(support);
        }
      } finally { contact.delete(); }
    }
  } finally { contacts.delete(); }
  return entities;
}

export function snapshot(runtime, _, buffers, type) {
  const { data, meta, robo } = runtime;
  const feedback = wrist(runtime);
  if (type !== 'robo-observe') return { roboapi: { ...feedback, judgeError: robo.judgeError } };
  const state = robo.coordinates.fromWrist(feedback.position, feedback.quaternion, data.qpos[meta.hand_q[side][0]]);
  return { roboapi: { ...feedback, state, entities: readEntities(runtime), matched: robo.judge?.matched ?? false } };
}
