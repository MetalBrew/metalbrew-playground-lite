import { msg } from '../locales/index.js';
import { loadSuperSonicLite, SuperSonicLite } from './supersonic-lite.js';
import { wristCameraMounts } from './wrist-camera-mounts.js';
import { initQP } from './qp.js';
import { loadModels, initMujoco, simulationConfiguration } from './engine.js';
import { PhysicsClock } from './physics-clock.js';
import { loadInference, Locus } from './robot-inference.js';
import { Matrix as M } from 'ml-matrix';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Downloads, runtimeResources, sceneResources, sceneIdForModel, scenePhysicsFiles, scenePhysicsGroups, resourceIdentity } from '../scenes/resources.js';

const mat = (a,r,c) => M.from1DArray(r,c,Array.from(a));
const arr = a => Array.from(a);
const clamp = (x,a,b) => Math.min(b,Math.max(a,x));

class Kinematics {
  constructor(model,meta,session,qp) {
    this.model=model;this.meta=meta;this.session=session;this.qp=qp;
    this.data=new mj.MjData(model);
    this.jp=new mj.DoubleBuffer(3*model.nv);this.jr=new mj.DoubleBuffer(3*model.nv);
    this.quat=new mj.DoubleBuffer(4);
    this.targetRotation=Array(9).fill(0);
    this.identity=Float64Array.from(M.eye(meta.joints.length).to1DArray());
    this.sense = new Int32Array(meta.joints.length);
    this.locus = session ? new Locus(mj, model, this.data, meta, session) : null;
    this.ptr=[6,36,7,7].map(n=>qp.mod._malloc(n*8));
  }
  setTargetRotation(target) {
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)this.targetRotation[i*3+j]=target[i][j];
    mj.mju_mat2Quat(this.quat,this.targetRotation);
  }
  setJoints(joints) {
    const {data, meta} = this;
    data.qpos.set(joints);
    for (const j of meta.joints) data.qpos[j] = clamp(data.qpos[j], meta.lower[j], meta.upper[j]);
  }
  async solve(targets, joints, policy, yaw) {
    const { meta } = this;
    this.setJoints(joints);
    policy.previous ??= meta.network_joints.map((joint) => this.data.qpos[joint]);
    const targetYaw = Number.isFinite(yaw) ? clamp(yaw, meta.lower[meta.yaw_q], meta.upper[meta.yaw_q]) : undefined;
    const result = await this.locus.solve(targets, this.data.qpos.slice(), policy, targetYaw);
    for (const q of meta.network_joints) result[q] = clamp(result[q], meta.lower[q], meta.upper[q]);
    return result;
  }
  update(){mj.mj_kinematics(this.model,this.data);mj.mj_comPos(this.model,this.data);}
  frameTerms(target,side){
    const b=this.meta.wrists[side];
    this.setTargetRotation(target);
    const t=[...this.quat.GetView(),...target.slice(0,3).map(r=>r[3])];
    const frame=[...this.data.xquat.slice(b*4,b*4+4),...this.data.xpos.slice(b*3,b*3+3)];
    const mod=this.qp.mod;
    mod.HEAPF64.set(t,this.ptr[2]/8);mod.HEAPF64.set(frame,this.ptr[3]/8);
    mod._frame_terms(...this.ptr);
    const error=arr(mod.HEAPF64.subarray(this.ptr[0]/8,this.ptr[0]/8+6));
    const map=mat(mod.HEAPF64.subarray(this.ptr[1]/8,this.ptr[1]/8+36),6,6);
    mj.mj_jacBody(this.model,this.data,this.jp,this.jr,b);
    const J=map.mmul(mat([...this.jp.GetView(),...this.jr.GetView()],6,this.model.nv));
    return {error,J};
  }
  objective(targets,initial,radius,movable){
    const {meta,data}=this,n=meta.joints.length,H=M.zeros(n,n),f=Array(n).fill(0);
    let cost=0,positionError=0,rotationError=0;
    for(let side=0;side<2;side++){
      const {error,J:full}=this.frameTerms(targets[side],side),J=M.zeros(6,n);
      const e=error.map((v,i)=>v*meta.task_weights[side*6+i]);
      for(let row=0;row<6;row++)for(let col=0;col<n;col++)J.set(row,col,full.get(row,meta.dofs[col])*meta.task_weights[side*6+row]);
      const transpose=J.transpose();
      H.add(transpose.mmul(J));
      const fc=transpose.mmul(M.columnVector(e)).to1DArray();
      fc.forEach((v,i)=>f[i]+=v);
      cost+=e.reduce((s,v)=>s+v*v,0);
      const body=meta.wrists[side];
      positionError=Math.max(positionError,Math.hypot(...targets[side].slice(0,3).map((row,i)=>row[3]-data.xpos[body*3+i])));
      rotationError=Math.max(rotationError,Math.hypot(...error.slice(3)));
    }
    const damping=1e-5+1e-3*cost,continuity=1e-8,upper=[],lower=[];
    for(let i=0;i<n;i++){
      const j=meta.joints[i],change=data.qpos[j]-initial[j];
      H.set(i,i,H.get(i,i)+damping+continuity);
      f[i]+=continuity*change;cost+=continuity*change*change;
      const enabled = !movable || movable.has(j);
      upper.push(enabled ? Math.min(.15,meta.upper[j]-data.qpos[j],initial[j]+radius-data.qpos[j]) : 0);
      lower.push(enabled ? Math.max(-.15,meta.lower[j]-data.qpos[j],initial[j]-radius-data.qpos[j]) : 0);
    }
    return {H:H.to1DArray(),f,upper,lower,cost,positionError,rotationError};
  }
  solveDaqp(targets,joints,precision=false,radius=Infinity,movable){
    this.setJoints(joints);this.update();
    const initial=this.data.qpos.slice(),tolerance=precision?1e-5:1e-4;
    let terms=this.objective(targets,initial,radius,movable),improved=false,stalled=false;
    const converged=()=>terms.positionError<tolerance&&terms.rotationError<tolerance*5;
    for(let iteration=0;iteration<(precision?32:16)&&!converged();iteration++){
      const {H,f,upper,lower}=terms,position=this.data.qpos.slice();
      const correction=this.qp.solve(H,f,this.identity,upper,lower,this.sense,msg.physics.ik);
      let accepted=false,scale=1;
      for(let backtrack=0;backtrack<8;backtrack++,scale*=.5){
        this.meta.joints.forEach((j,i)=>{this.data.qpos[j]=clamp(position[j]+scale*correction[i],this.meta.lower[j],this.meta.upper[j]);});
        this.update();
        const trial=this.objective(targets,initial,radius,movable);
        if(trial.cost<terms.cost-1e-14){terms=trial;accepted=true;improved=true;break;}
      }
      if(!accepted){this.data.qpos.set(position);this.update();stalled=true;break;}
      if(correction.every(v=>Math.abs(v*scale)<1e-6)){stalled=true;break;}
    }
    const bounded=this.meta.joints.some(j=>Math.abs(this.data.qpos[j]-initial[j])>=radius-1e-6);
    this.needsRefinement=improved&&(!stalled||bounded)&&!converged();
    return this.data.qpos;
  }
}

class Collision {
  constructor(model, meta, qp) {
    this.model = model;
    this.meta = meta;
    this.qp = qp;
    this.data = new mj.MjData(model);
    const option = model.opt;
    this.dt = option.timestep;
    option.disableflags &= ~mj.mjtDisableBit.mjDSBL_CONTACT.value;
    option.disableflags |= mj.mjtDisableBit.mjDSBL_MULTICCD.value;
    option.enableflags |= mj.mjtEnableBit.mjENBL_SPECULATIVE.value;
    option.delete();
    mj.mj_setConst(model, this.data);
    this.force = [0, 0, 0];
    this.torque = [0, 0, 0];
    this.point = [0, 0, 0];
    this.relative = new mj.DoubleBuffer(model.nv);
    this.segment = new mj.DoubleBuffer(6);
    this.closest = new Map();
    const n = meta.driven_v.length;
    this.identity = new Float64Array(n * n);
    for (let i = 0; i < n; i++) this.identity[i * n + i] = 1;
    this.linear = new Float64Array(n);
    this.offset = new Float64Array(n);
    this.allocate(n + 64);
  }

  allocate(capacity) {
    const n = this.linear.length;
    this.matrix = new Float64Array(capacity * n);
    this.matrix.set(this.identity);
    this.lower = new Float64Array(capacity);
    this.upper = new Float64Array(capacity).fill(Infinity);
    this.sense = new Int32Array(capacity);
  }

  jacobian(contact, segment, distance) {
    const { model, data, force, torque, point, relative } = this;
    const bodies = model.geom_bodyid, welds = model.body_weldid;
    const a = bodies[contact.geom1], b = bodies[contact.geom2];
    const normal = contact.frame, pos = contact.pos;
    for (let i = 0; i < 3; i++) {
      force[i] = segment ? (segment[i + 3] - segment[i]) / distance : normal[i];
      point[i] = segment ? segment[i + 3] : pos[i];
    }
    relative.GetView().fill(0);
    if (welds[b]) mj.mj_applyFT(model, data, force, torque, point, b, relative);
    if (welds[a]) {
      for (let i = 0; i < 3; i++) {
        force[i] = -force[i];
        if (segment) point[i] = segment[i];
      }
      mj.mj_applyFT(model, data, force, torque, point, a, relative);
    }
    return relative.GetView();
  }

  detect() {
    const { model, data: query } = this;
    mj.mj_kinematics(model, query);
    mj.mj_comPos(model, query);
    mj.mj_comVel(model, query);
    mj.mj_collision(model, query);
  }

  constrain(data, velocity, position, torqueControl) {
    const { model, meta, data: query, dt, closest } = this;
    const gain = torqueControl ? 5 : meta.approach_gain;
    const clearance = meta.clearance + (torqueControl ? .003 : 0);
    const n = velocity.length, qpos = data.qpos;
    if (!qpos.every(Number.isFinite) || !data.qvel.every(Number.isFinite) || !position.every(Number.isFinite) || !velocity.every(Number.isFinite)) throw new Error(msg.physics.invalidConstraints);
    if (velocity.every(value => value === 0)) return velocity;
    const pose = query.qpos, speed = query.qvel, active = query.eq_active;
    pose.set(qpos);
    speed.set(data.qvel);
    active.set(data.eq_active);
    query.mocap_pos.set(data.mocap_pos);
    query.mocap_quat.set(data.mocap_quat);
    for (let i = 0; i < n; i++) {
      this.offset[i] = (position[i] - qpos[meta.driven_q[i]]) / dt;
      speed[meta.driven_v[i]] = velocity[i] + this.offset[i];
    }
    for (const [eq, followerQ, driverQ, followerV, driverV, , offset, scale] of meta.followers) {
      if (!active[eq]) continue;
      pose[followerQ] = offset + scale * pose[driverQ];
      speed[followerV] = scale * speed[driverV];
    }
    this.detect();
    const required = n + query.ncon;
    if (required > this.lower.length) this.allocate(Math.max(required, this.lower.length * 2));
    let feasible = true;
    for (let i = 0; i < n; i++) {
      this.lower[i] = Math.max(-meta.speed[i], Math.min(meta.lower[i] - position[i], 0) / dt);
      this.upper[i] = Math.min(meta.speed[i], Math.max(meta.upper[i] - position[i], 0) / dt);
      if (velocity[i] < this.lower[i] || velocity[i] > this.upper[i]) feasible = false;
    }
    let count = n;
    if (query.ncon) {
      const contacts = query.contact;
      try {
        for (let i = 0; i < query.ncon; i++) {
          const contact = contacts.get(i);
          const a = contact.geom1, b = contact.geom2;
          if (a < 0 || b < 0 || !(meta.robot[a] || meta.robot[b])) {
            contact.delete();
            continue;
          }
          const pair = Math.min(a, b) * model.ngeom + Math.max(a, b);
          const previous = closest.get(pair);
          if (previous && previous.dist <= contact.dist) contact.delete();
          else {
            previous?.delete();
            closest.set(pair, contact);
          }
        }
        for (const contact of closest.values()) {
          let distance = contact.dist, segment;
          if (distance <= 1e-8 || distance >= contact.includemargin) {
            distance = mj.mj_geomDistance(model, query, contact.geom1, contact.geom2, 1e6, this.segment);
            if (Math.abs(distance) > 1e-8) segment = this.segment.GetView();
          }
          const full = this.jacobian(contact, segment, distance);
          for (const [eq, , , follower, driver, , , scale] of meta.followers) {
            if (active[eq]) full[driver] += scale * full[follower];
          }
          let norm = 0, offset = 0, projected = 0, minimum = 0;
          for (let j = 0; j < n; j++) {
            const value = full[meta.driven_v[j]];
            this.matrix[count * n + j] = value;
            norm += value * value;
            offset += value * this.offset[j];
            projected += value * velocity[j];
            minimum += value * (value >= 0 ? this.lower[j] : this.upper[j]);
          }
          const approach = Math.max(distance - clearance, 0) * gain;
          const lower = Math.min(-approach - offset, 0);
          if (norm < 1e-16 || lower <= minimum) continue;
          this.lower[count++] = lower;
          if (projected < lower) feasible = false;
        }
      } finally {
        for (const contact of closest.values()) contact.delete();
        closest.clear();
        contacts.delete();
      }
    }
    if (feasible) return velocity;
    for (let i = 0; i < n; i++) this.linear[i] = -velocity[i];
    return this.qp.solve(this.identity, this.linear, this.matrix.subarray(0, count * n), this.upper.subarray(0, count), this.lower.subarray(0, count), this.sense.subarray(0, count), msg.physics.avoidance);
  }

  dispose() {
    this.relative.delete();
    this.segment.delete();
    this.data.delete();
    this.model.delete();
  }
}

const extensions = import.meta.glob('../scenes/*/physics.js');
const retainedResources = new Set();
let loadTask = Promise.resolve();
let initialization, engineReady, solverReady;
let active;
let selected;
let token = 0;
let running = false;
let ikTask;
let requestedBackend = 'Locus';
let qp, ik;
const matrix = new Matrix4(), inverse = new Matrix4();
const p = new Vector3(), q = new Quaternion(), unit = new Vector3(1, 1, 1);
const downloads = new Downloads((file) => self.postMessage({ type: 'download', id: token, ...file }));
const progress = (step, status, id = token) => { if (id === token) self.postMessage({ type: 'progress', id, step, status }); };

async function initialize(id, solver = 'Locus') {
  engineReady ??= initMujoco(downloads).then((engine) => { self.mj = engine; });
  solverReady ??= initQP(downloads).then((solver) => { qp = solver; return solver; });
  if (!solver) { await Promise.all([engineReady, solverReady]); return; }
  progress('ik', 'active', id);
  const metadataTask = downloads.load(['physics/locus.json']).then(() => downloads.json('physics/locus.json'));
  const sessionTask = solver === 'Locus' ? metadataTask.then((meta) => loadInference(downloads, meta.weights)) : Promise.resolve(null);
  const modelTask = (async () => {
    const [, [bytes]] = await Promise.all([engineReady, downloads.load(['physics/locus.mjb'])]);
    return loadModels(mj, bytes, msg.physics.locusFailed)[0];
  })();
  const tasks = [solverReady, sessionTask, modelTask, metadataTask];
  const results = await Promise.allSettled(tasks.map((task) => task.catch((error) => { downloads.cancel(); throw error; })));
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) {
    if (results[1].status === 'fulfilled') await results[1].value?.release();
    if (results[2].status === 'fulfilled') results[2].value.delete();
    throw failed.reason;
  }
  ik = new Kinematics(results[2].value, results[3].value, results[1].value, qp);
  downloads.release(runtimeResources);
}

async function prepare(name, id) {
  const bytes = downloads.bytes(`scenes/${name}/physics.mjb`), meta = downloads.json(`scenes/${name}/physics.json`);
  const [model, collisionModel] = loadModels(mj, bytes, msg.physics.loadFailed(name), 2);
  const impedance = model.eq_solimp;
  for (const eq of meta.motion_eq) { impedance[eq * 5] = .9; impedance[eq * 5 + 1] = .95; }
  meta.simulation = simulationConfiguration(model, meta);
  for (const [key, value] of Object.entries(meta.collision_masks)) collisionModel[key].set(value);
  delete meta.collision_masks;
  const runtime = { name, model, meta, data: new mj.MjData(model), collision: new Collision(collisionModel, meta.collision_meta, qp), position: new Float64Array(meta.driven_q.length), velocity: new Float64Array(meta.driven_q.length), paused: false, targets: structuredClone(meta.targets), hands: structuredClone(meta.hand_commands), target: new Float64Array(meta.controlled_q.length), joints: new Float64Array(meta.controlled_q.length), dirty: true, revision: 0, layout: 0, stable: Array(5).fill(NaN) };
  runtime.servo = meta.servo_a?.length ? { position: new Float64Array(meta.controlled_q.length), velocity: new Float64Array(meta.controlled_q.length) } : null;
  selected = runtime;
  runtime.skin = meta.skin.map((skin) => ({
    size: skin.vertices.length * 3,
    bones: skin.bones.map(({ body, vertices, weights, position, quaternion }) => {
      inverse.compose(p.fromArray(position), q.set(quaternion[1], quaternion[2], quaternion[3], quaternion[0]), unit).invert();
      const local = new Float32Array(vertices.length * 3);
      vertices.forEach((index, i) => p.fromArray(skin.vertices[index]).applyMatrix4(inverse).toArray(local, i * 3));
      return { body, vertices, weights, local };
    }),
  }));
  delete meta.skin;
  const extension = extensions[`../scenes/${sceneIdForModel(name)}/physics.js`];
  runtime.extension = extension ? await extension() : {};
  await runtime.extension.initialize?.(runtime, downloads);
  reset(runtime, false, true);
  downloads.release([...scenePhysicsFiles(name), ...scenePhysicsGroups(name).flatMap(({ resources }) => resources)]);
  return runtime;
}

function resetSuperSonic(runtime) {
  const solver = runtime.superSonic;
  runtime.superSonic = undefined;
  setSuperSonicActuation(runtime, false);
  if (solver) void Promise.resolve(ikTask).then(() => solver.dispose());
}

function setSuperSonicActuation(runtime, enabled) {
  const { model, data, meta, superSonicServos } = runtime;
  if (enabled === !!superSonicServos) return;
  meta.motion_eq.forEach(eq => { data.eq_active[eq] = enabled ? 0 : model.eq_active0[eq]; });
  if (enabled) {
    runtime.superSonicServos = meta.servo_a.map(a => [model.actuator_gainprm[a * 10], model.actuator_biasprm[a * 10 + 1], model.actuator_biasprm[a * 10 + 2]]);
    meta.servo_a.forEach(a => { model.actuator_gainprm[a * 10] = model.actuator_biasprm[a * 10 + 1] = model.actuator_biasprm[a * 10 + 2] = 0; });
    return;
  }
  meta.servo_a.forEach((a, i) => {
    [model.actuator_gainprm[a * 10], model.actuator_biasprm[a * 10 + 1], model.actuator_biasprm[a * 10 + 2]] = superSonicServos[i];
  });
  runtime.superSonicServos = undefined;
  meta.controlled_q.forEach((q, i) => { runtime.target[i] = data.qpos[q]; data.qfrc_applied[meta.driven_v[i]] = 0; });
  resetActuation(runtime);
}

function reset(runtime, objectsOnly = false, initial = false) {
  runtime.revision++;
  const { model, data, meta } = runtime;
  if (objectsOnly) {
    meta.object_q.forEach((index) => { data.qpos[index] = meta.initial.qpos[index]; });
    meta.object_v.forEach((index) => { data.qvel[index] = 0; });
  } else {
    runtime.bodyYaw = null;
    runtime.locusPolicy = null;
    resetSuperSonic(runtime);
    runtime.lastLocusStep = -Infinity;
    mj.mj_resetData(model, data);
    Object.entries(meta.initial).forEach(([key, value]) => data[key].set(value.flat()));
    runtime.targets = structuredClone(meta.targets);
    runtime.hands = structuredClone(meta.hand_commands);
    meta.controlled_q.forEach((index, i) => { runtime.target[i] = data.qpos[index]; });
    runtime.dirty = false;
    resetActuation(runtime);
  }
  runtime.extension.reset?.(runtime, objectsOnly, initial);
  mj.mj_forward(model, data);
  runtime.extension.resetAfter?.(runtime);
}

function resetMotion(runtime) {
  runtime.bodyYaw = null;
  runtime.locusPolicy = null;
  resetSuperSonic(runtime);
  runtime.lastLocusStep = -Infinity;
  runtime.revision++;
  const { model, data, meta } = runtime;
  data.qpos.set(meta.initial.qpos.slice(0, meta.object_q[0]));
  const count = meta.object_v[0];
  data.qvel.fill(0, 0, count);
  data.qacc.fill(0, 0, count);
  data.qacc_warmstart.fill(0, 0, count);
  runtime.targets = structuredClone(meta.targets);
  runtime.hands = structuredClone(meta.hand_commands);
  meta.controlled_q.forEach((index, i) => { runtime.target[i] = data.qpos[index]; });
  runtime.dirty = false;
  resetActuation(runtime);
  mj.mj_forward(model, data);
  runtime.extension.resetMotion?.(runtime);
}

function applyMotionTargets({ model, meta, position }) {
  const equality = model.eq_data, rest = model.qpos0, stride = equality.length / model.neq;
  for (let i = 0; i < meta.motion_eq.length; i++) equality[meta.motion_eq[i] * stride] = position[i] - rest[meta.controlled_q[i]];
}

function resetActuation(runtime) {
  const { data, meta, position } = runtime;
  meta.driven_q.forEach((index, i) => { position[i] = data.qpos[index]; });
  applyMotionTargets(runtime);
  applyServos(runtime, true);
  meta.hand_a.forEach((actuators, side) => actuators.forEach((a, i) => { data.ctrl[a] = data.qpos[meta.hand_q[side][i]]; }));
}

function applyServos(runtime, reset = false) {
  const { servo, model, data, meta, position } = runtime;
  if (!servo) return;
  const alpha = meta.dt / (.025 + meta.dt);
  const feedforward = meta.servo_velocity_feedforward ?? 1;
  meta.servo_a.forEach((a, i) => {
    if (reset) servo.velocity[i] = 0;
    else servo.velocity[i] += alpha * ((position[i] - servo.position[i]) / meta.dt - servo.velocity[i]);
    servo.position[i] = position[i];
    data.ctrl[a] = position[i] + (data.qfrc_bias[meta.driven_v[i]] - model.actuator_biasprm[a * 10 + 2] * servo.velocity[i] * feedforward) / model.actuator_gainprm[a * 10];
  });
}

function step(runtime, horizon = runtime.meta.dt) {
  const { data, model, meta } = runtime, dt = meta.dt;
  const positions = runtime.position, qpos=data.qpos;
  const sonic = !!runtime.superSonicServos;
  for (let i = 0; i < meta.controlled_q.length; i++) {
    const q = qpos[meta.controlled_q[i]], error = meta.arm_speed[i] * dt;
    positions[i] = sonic ? q : clamp(positions[i], q - error, q + error);
  }
  let velocity = runtime.velocity, scale = horizon;
  runtime.target.forEach((value, i) => {
    const delta = value - positions[i];
    if (sonic) {
      const { kp, kd } = runtime.superSonicActuators[i];
      const limit = meta.arm_speed[i] * .5;
      velocity[i] = clamp((kp * delta - data.qfrc_bias[meta.driven_v[i]]) / kd, -limit, limit);
    } else {
      velocity[i] = delta;
      scale = Math.max(scale, Math.abs(delta) / meta.arm_speed[i]);
    }
  });
  if (!sonic) for (let i = 0; i < runtime.target.length; i++) velocity[i] /= scale;
  let offset = runtime.target.length;
  runtime.hands.forEach((hand, side) => {
    hand.forEach((value, i) => { velocity[offset + i] = clamp((value - positions[offset + i]) / horizon, -meta.hand_speeds[side], meta.hand_speeds[side]); });
    offset += hand.length;
  });
  velocity = runtime.collision.constrain(data, velocity, positions, sonic);
  for (let i = 0; i < positions.length; i++) positions[i] += velocity[i] * dt;
  applyMotionTargets(runtime);
  if (sonic) {
    runtime.superSonicActuators.forEach(({ kd, force }, i) => {
      const dof = meta.driven_v[i];
      const torque = data.qfrc_bias[dof] + kd * (velocity[i] - data.qvel[dof]);
      data.qfrc_applied[dof] = clamp(torque, force[0], force[1]);
    });
  } else applyServos(runtime);
  offset = meta.controlled_q.length;
  meta.hand_a.forEach((actuators) => {
    actuators.forEach((a, i) => { data.ctrl[a] = positions[offset + i]; });
    offset += actuators.length;
  });
  runtime.extension.beforeStep?.(runtime);
  mj.mj_step(model, data);
  if(runtime.extension.step){mj.mj_kinematics(model,data);runtime.extension.step(runtime);}
}

function snapshot(runtime, id, type = 'snapshot', buffers, extra) {
  const { data, model, meta } = runtime;
  mj.mj_kinematics(model,data);
  const xpos=data.xpos,xquat=data.xquat;
  const poses = buffers?.poses || (meta.render_initial ? Float32Array.from(meta.render_initial) : new Float32Array(model.nbody * 7));
  for (let i = 0; i < model.nbody; i++) {
    const body = meta.render_bodies?.[i] ?? i;
    for (let j = 0; j < 3; j++) poses[body * 7 + j] = xpos[i * 3 + j];
    for (let j = 0; j < 4; j++) poses[body * 7 + j + 3] = xquat[i * 4 + j];
  }
  const extraStatus = runtime.extension.snapshot?.(runtime, poses, buffers, type) || {};
  const skins = runtime.skin.map((skin, index) => {
    const result = buffers?.skins[index] || new Float32Array(skin.size);
    result.fill(0);
    for (const bone of skin.bones) {
      const b = bone.body;
      matrix.compose(p.fromArray(xpos, b * 3), q.set(xquat[b * 4 + 1], xquat[b * 4 + 2], xquat[b * 4 + 3], xquat[b * 4]), unit);
      bone.vertices.forEach((v, i) => {
        p.fromArray(bone.local, i * 3).applyMatrix4(matrix).multiplyScalar(bone.weights[i]);
        result[v * 3] += p.x; result[v * 3 + 1] += p.y; result[v * 3 + 2] += p.z;
      });
    }
    return result;
  });
  if (meta.flex) {
    const vertices = data.flexvert_xpos;
    let offset = 0;
    for (const count of meta.flex) {
      const result = buffers?.skins[skins.length] || new Float32Array(count * 3);
      result.set(vertices.subarray(offset, offset + result.length));
      skins.push(result);
      offset += result.length;
    }
  }
  const status = { time: data.time, contacts: data.ncon, ...extraStatus, paused: runtime.paused, rate: runtime.rate ?? 1, backend: requestedBackend };
  const qpos = import.meta.env.MODE === 'recorder' || runtime.robo ? buffers?.qpos || new Float32Array(data.qpos.length) : null;
  if (qpos) qpos.set(data.qpos);
  runtime.extension.status?.(runtime, status);
  const sceneRevision = runtime.extension.sceneRevision?.(status);
  const field = runtime.extension.field?.(runtime, buffers?.field) || null;
  const targets = runtime.targets;
  const transfer = [poses.buffer, ...(qpos ? [qpos.buffer] : []), ...skins.map((v) => v.buffer)];
  if (field) transfer.push(field.values.buffer);
  const metadata = type === 'loaded' ? { ...meta, wristCameras: wristCameraMounts(mj, model, meta) } : undefined;
  self.postMessage({ type, id, ticked: !!buffers, poses, qpos, skins, status, field, sceneRevision, targets, ...(metadata ? { metadata } : {}), ...extra }, transfer);
}

function failPhysics(error) {
  running = false;
  clock.stop();
  self.postMessage({ type: 'error', id: token, message: msg.physics.stopped(error.message) });
}

let superSonicAsset;
function prepareSuperSonic() {
  superSonicAsset ??= loadSuperSonicLite(downloads).catch((error) => { superSonicAsset = undefined; throw error; });
  return superSonicAsset;
}

async function solveSuperSonic(runtime, targets, isCurrent) {
  const asset = await prepareSuperSonic();
  if (!isCurrent()) return null;
  if (!runtime.superSonic) {
    const slots = asset.config.joints.map(name => {
      const j = mj.mj_name2id(runtime.model, mj.mjtObj.mjOBJ_JOINT.value, name);
      if (j < 0 && !name.startsWith('head_')) throw new Error(msg.physics.missingJoint(name));
      return { q: j < 0 ? -1 : runtime.model.jnt_qposadr[j], v: j < 0 ? -1 : runtime.model.jnt_dofadr[j] };
    });
    runtime.superSonic = new SuperSonicLite(asset, slots);
    runtime.superSonicOrder = runtime.meta.controlled_q.map(q => slots.findIndex(slot => slot.q === q));
    runtime.superSonicBase = mj.mj_name2id(runtime.model, mj.mjtObj.mjOBJ_BODY.value, 'base_link');
    if (runtime.superSonicOrder.includes(-1)) throw new Error(msg.physics.incompleteMap);
    runtime.superSonicActuators = runtime.superSonicOrder.map((index, i) => {
      const [kp, kd] = asset.config.gains[index];
      const inertia = runtime.model.dof_M0[runtime.meta.driven_v[i]];
      return { kp, kd: Math.max(kd, 2 * Math.sqrt(kp * inertia)), force: asset.config.force[index] };
    });
    runtime.superSonicShoulders = ['left', 'right'].map(side => mj.mj_name2id(runtime.model, mj.mjtObj.mjOBJ_JOINT.value, `${side}_shoulder_pitch_joint`));
  }
  const { model, data, superSonicBase: base } = runtime;
  mj.mj_kinematics(model, data);
  const wrists = targets.map((target, side) => {
    ik.setTargetRotation(target);
    const position = new Vector3(...target.slice(0, 3).map(row => row[3]));
    const anchor = new Vector3().fromArray(data.xanchor, runtime.superSonicShoulders[side] * 3);
    position.sub(anchor);
    if (position.lengthSq() > asset.config.reach[side] ** 2) position.setLength(asset.config.reach[side]);
    return [...position.add(anchor).toArray(), ...ik.quat.GetView()];
  });
  const joints = await runtime.superSonic.solve(data, wrists, data.xpos.subarray(base * 3, base * 3 + 3));
  return runtime.superSonicOrder.map(index => joints[index]);
}

const superSonicDue = runtime => runtime.data.time + 1e-9 >= runtime.lastLocusStep + (runtime.superSonic?.config.dt ?? .02);

function solveTargets() {
  if (ikTask || !running || !active || active.paused || (!active.dirty && requestedBackend !== 'SuperSonicLite')) return;
  const current = active, id = token;
  const revision = current.revision, targets = structuredClone(current.targets);
  const isCurrent = () => id === token && running && revision === current.revision;
  const tracking = requestedBackend === 'Locus', sonic = requestedBackend === 'SuperSonicLite', yaw = current.bodyYaw;
  if (sonic ? !superSonicDue(current) : tracking && current.data.time + 1e-9 < current.lastLocusStep + .01) return;
  const policy = tracking ? { ...current.locusPolicy } : null;
  if (tracking || sonic) current.lastLocusStep = current.data.time;
  if (tracking) current.meta.controlled_q.forEach((j, i) => { current.joints[i] = current.data.qpos[j]; });
  current.dirty = false;
  ikTask = Promise.resolve().then(async () => {
    const result = sonic ? await solveSuperSonic(current, targets, isCurrent) : tracking ? await ik.solve(targets, current.joints, policy, yaw) : ik.solveDaqp(targets, current.target, !!current.extension.precisionIK, .15);
    if (result && isCurrent()) {
      if (sonic) setSuperSonicActuation(current, true);
      if (tracking) current.locusPolicy = policy;
      const refine = (tracking || ik.needsRefinement) && result.some((q, i) => Math.abs(q - current.target[i]) > (tracking ? 1e-4 : 1e-5));
      current.target.set(result); current.dirty ||= refine;
    }
  }).catch((error) => { if (isCurrent()) failPhysics(error); }).finally(() => {
    ikTask = null;
    if (!isCurrent() && requestedBackend === 'SuperSonicLite') {
      if (current === active && revision === current.revision) current.lastLocusStep = -Infinity;
      solveTargets();
    }
  });
}

const clock = new PhysicsClock({
  catchUp: () => active.extension.catchUp === true,
  canStep: () => requestedBackend !== 'SuperSonicLite' || (!ikTask && !superSonicDue(active)),
  timestep: () => active.meta.dt,
  step: () => step(active),
  afterSteps(elapsed) {
    const current = active;
    if (current.extension.afterSteps) { mj.mj_kinematics(current.model, current.data); current.extension.afterSteps(current); }
    if (current.extension.control?.(current, elapsed)) current.dirty = true;
    const now = performance.now();
    if (now - current.rateTime >= 250) {
      current.rate = (current.data.time - current.rateSimulation) / ((now - current.rateTime) / 1000);
      current.rateTime = now; current.rateSimulation = current.data.time;
    }
    solveTargets();
  },
  error: failPhysics,
});

function startClock() {
  if (!running || !active || active.paused) return;
  active.rate = 1;
  active.rateTime = performance.now(); active.rateSimulation = active.data.time;
  clock.start();
  solveTargets();
}

function releaseScene() {
  if (!selected) return;
  selected.extension?.dispose?.(selected);
  resetSuperSonic(selected);
  selected.collision.dispose();
  selected.data.delete();
  selected.model.delete();
  selected = null;
}

export async function handlePhysicsMessage({ data: message }) {
  if (message.type === 'load' || message.type === 'stop') {
    const id = message.id;
    token = id; running = false; active = null;
    clock.stop();
    downloads.cancel();
    loadTask = loadTask.then(async () => {
      await ikTask;
      const environment = message.type === 'load' ? resourceIdentity(sceneResources(message.name)) + String(extensions[`../scenes/${sceneIdForModel(message.name)}/physics.js`] || '') : null;
      const groups = message.type === 'load' ? scenePhysicsGroups(message.name) : [];
      let runtime;
      try {
        if (message.type === 'load' && id === token && selected?.environment === environment) {
          const runtime = selected;
          runtime.name = message.name;
          reset(runtime, false, true);
          for (const key of sceneResources(message.name)) {
            const file = downloads.files.get(key);
            if (file) downloads.report({ ...file.status, cached: true });
          }
          progress('simulation', 'done', id); progress('ik', 'done', id);
          for (const group of groups) progress(group.id, 'done', id);
          progress('ready', 'active', id);
          snapshot(runtime, id, 'loaded');
          return;
        }
        releaseScene();
        if (message.type === 'stop' || id !== token) return;
        const keys = sceneResources(message.name).filter((key) => {
          if ((runtimeResources.includes(key) && initialization) || retainedResources.has(key)) {
            const file = downloads.files.get(key);
            if (file) downloads.report({ ...file.status, cached: true });
            return false;
          }
          return true;
        });
        const sceneTask = downloads.load(scenePhysicsFiles(message.name));
        const extensionLoader = extensions[`../scenes/${sceneIdForModel(message.name)}/physics.js`];
        const extensionTasks = groups.map(async (group) => {
          const [extension] = await Promise.all([extensionLoader(), downloads.load(group.resources.filter((key) => keys.includes(key)))]);
          progress(group.id, 'active', id);
          await extension.preload(downloads);
          for (const key of group.retained) retainedResources.add(key);
        });
        initialization ??= initialize(id).catch((error) => { initialization = undefined; throw error; });
        const prepareTask = (async () => {
          await Promise.all([sceneTask, ...extensionTasks, engineReady, solverReady]);
          if (id !== token) return;
          progress('simulation', 'active', id);
          runtime = await prepare(message.name, id);
          progress('simulation', 'done', id);
          for (const group of groups) progress(group.id, 'done', id);
        })();
        const results = await Promise.allSettled([initialization.then(() => progress('ik', 'done', id)), prepareTask, sceneTask, ...extensionTasks].map((task) => task.catch((error) => { downloads.cancel(); throw error; })));
        const failed = results.find((result) => result.status === 'rejected');
        if (failed) throw failed.reason;
        if (id !== token) { releaseScene(); downloads.release(keys); return; }
        runtime.environment = environment;
        progress('ready', 'active', id);
        ik.model.body_pos.set(runtime.meta.ik_body_pos.flat());
        snapshot(runtime, id, 'loaded');
      } catch (error) {
        releaseScene();
        if (id === token) {
          console.error(error);
          self.postMessage({ type: 'error', id, message: error?.message || String(error) });
        }
      }
    });
    return;
  }
  if (message.id !== token || !selected) return;
  const current = selected;
  if (message.type === 'suspend') {
    running = false;
    clock.stop();
    await ikTask;
    if (message.id === token && selected === current) snapshot(current, token, 'suspended');
    return;
  }
  if (message.type === 'activate') { active = selected; running = true; startClock(); }
  else if (message.type === 'tick') {
    if (running) snapshot(current, token, 'snapshot', message);
    return;
  }
  else if (message.type === 'inputs') {
    for (const input of message.inputs) {
      if (input.type === 'target') { current.targets[input.side] = input.pose; current.bodyYaw = input.yaw; current.dirty = true; }
      else if (input.type === 'hands') current.hands[input.side] = input.values;
      else current.extension.input?.(current, input);
    }
    solveTargets();
    return;
  }
  else if (message.type === 'pause') {
    current.paused = !current.paused;
    if (current.paused) {
      clock.stop();
      if (requestedBackend !== 'SuperSonicLite') current.revision++;
      current.dirty = true;
      current.rate = 0;
    }
    else startClock();
  }
  else if (message.type === 'reset') { reset(current, message.objectsOnly); clock.stop(); startClock(); }
  else if (message.type === 'reset-motion') { resetMotion(current); clock.stop(); startClock(); }
  else if (message.type === 'backend' && ['Locus', 'DAQP', 'SuperSonicLite'].includes(message.value) && requestedBackend !== message.value) {
    requestedBackend = message.value;
    current.revision++;
    current.locusPolicy = null;
    resetSuperSonic(current);
    current.lastLocusStep = -Infinity;
    current.dirty = true;
    solveTargets();
  }
  else if (current.extension.message?.(current, message)) { snapshot(current, token, message.type); return; }
  if (!running || current.paused) snapshot(current, token);
}

export async function createApplicationBackend(name, id, { poseIK = true } = {}) {
  token = id;
  const ready = poseIK ? (initialization ??= initialize(id, 'DAQP')) : initialize(id, null);
  await Promise.all([ready, downloads.load([...scenePhysicsFiles(name), ...scenePhysicsGroups(name).flatMap(({ resources }) => resources.filter((key) => !retainedResources.has(key)))])]);
  const runtime = await prepare(name, id);
  if (poseIK) {
    ik.model.body_pos.set(runtime.meta.ik_body_pos.flat());
    progress('ik', 'done', id);
  }
  progress('simulation', 'done', id);
  return {
    runtime, mj: self.mj, qp,
    createValidationState() {
      const { model, meta, collision, position, velocity, target, servo } = runtime;
      return { model, meta, collision, data: new mj.MjData(model), position: position.slice(), velocity: velocity.slice(), target: target.slice(), servo: structuredClone(servo), extension: {}, revision: 0 };
    },
    restoreMotionTargets() { applyMotionTargets(runtime); },
    resumeDynamics() {
      runtime.data.qvel.fill(0);
      runtime.data.qacc_warmstart.fill(0);
      resetActuation(runtime);
      mj.mj_forward(runtime.model, runtime.data);
    },
    step(state = runtime, horizon) { step(state, horizon); },
    reset(state = runtime) { reset(state); },
    snapshot(id, extra) { snapshot(runtime, id, 'snapshot', undefined, extra); },
    fitPose(targets, joints, precision, movable) {
      if (!poseIK) throw new Error(msg.physics.noTools);
      return Array.from(ik.solveDaqp(targets, joints, precision, Infinity, movable));
    },
    message(value) { runtime.extension.message?.(runtime, value); },
    dispose: releaseScene,
  };
}
