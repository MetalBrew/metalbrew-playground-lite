import { msg } from '../../language.js';
import { Quaternion, Vector3 } from 'three';
import { initMujoco, simulationConfiguration } from '../../engine.js';
import { dynamicsResources } from '../../runtime.js';
import { bindHandContacts } from './contact-hands.js';
import { createSimulationPanel } from './panel.js';

function bindJoints(visual, joints) {
  return joints.map(({ node, qpos, rest, axis }) => {
    const object = visual.scene.getObjectByName(node);
    if (!object) throw new Error(msg.highFive.missingJoint(node));
    return { object, qpos, rest: new Quaternion().fromArray(rest), axis: new Vector3().fromArray(axis) };
  });
}

function contactLoads(mj, model, data, buffer, { geomOwner, geomLane, geomPart }, projection) {
  const loads = { hands: projection.hands, contactForce: 0, contactCount: 0, nonHandContactForce: 0, fingerForce: 0, laneForces: [0, 0] };
  if (!data.ncon) return loads;
  const list = data.contact;
  try {
    for (let i = 0; i < data.ncon; i++) {
      const contact = list.get(i);
      try {
        const { geom1, geom2 } = contact;
        if (geom1 < 0 || geom2 < 0 || geomOwner[geom1] < 0 || geomOwner[geom2] < 0 || geomOwner[geom1] === geomOwner[geom2]) continue;
        mj.mj_contactForce(model, data, i, buffer);
        const wrench = buffer.GetView(), force = wrench[0];
        if (force <= 0) continue;
        const firstIsA = geomOwner[geom1] === 0;
        projection.add(firstIsA ? geom1 : geom2, firstIsA ? -1 : 1, contact, wrench);
        if (geomPart[geom1] === 'body' || geomPart[geom2] === 'body') {
          loads.nonHandContactForce += force;
          continue;
        }
        loads.contactForce += force;
        loads.contactCount++;
        const lane = geomLane[geom1];
        if (lane >= 0 && lane === geomLane[geom2]) loads.laneForces[lane] += force;
        if (geomPart[geom1] === 'finger' || geomPart[geom2] === 'finger') loads.fingerForce += force;
      } finally { contact.delete(); }
    }
  } finally { list.delete(); }
  return loads;
}

function createDynamics(mj, model, metadata, visual) {
  const { times, controls, initialQpos, period } = metadata;
  const timestep = model.opt.timestep;
  if (initialQpos.length !== model.nq || times.length < 2 || times.length !== controls.length ||
      times[0] !== 0 || times.at(-1) !== period || controls.some((row) => row.length !== model.nu)) {
    throw new Error(msg.highFive.mismatch);
  }
  let joints = visual ? bindJoints(visual, metadata.joints) : [];
  const springs = [];
  for (let joint = 0; joint < model.njnt; joint++) {
    if (model.jnt_stiffness[joint] > 0) {
      const address = model.jnt_qposadr[joint];
      springs.push([address, model.qpos_spring[address]]);
    }
  }
  const projection = bindHandContacts(mj, model, metadata);
  const data = new mj.MjData(model);
  const force = new mj.DoubleBuffer(6);
  const rotation = new Quaternion();
  let tick = 0, remaining = 0, key = 0, revision = 0, seeking = false, disposed = false, status;

  let host, panel, playing = false;

  function displayPose() {
    if (!visual) return;
    const qpos = data.qpos;
    for (const { object, rest, axis, qpos: address } of joints) {
      object.quaternion.copy(rest).multiply(rotation.setFromAxisAngle(axis, qpos[address]));
    }
    visual.syncTransforms();
  }

  function attach(nextVisual) {
    joints = bindJoints(nextVisual, metadata.joints);
    visual = nextVisual;
    displayPose();
  }

  function publish() {
    if (!panel) return;
    panel.update(status, playing);
    host.observe({ time: status.time, paused: !playing });
  }

  function setPlaying(value) {
    playing = value;
    host.setPlaying(playing);
    publish();
    return playing;
  }

  async function hold(side) {
    setPlaying(false);
    try {
      await seek(period * (side === 'left' ? 0.25 : 0.75));
      host?.redraw();
    } catch (error) {
      if (error.name !== 'AbortError') host?.onError(error);
    }
  }

  function mount(container, services) {
    host = services;
    let close = false;
    panel = createSimulationPanel(container, visual, {
      period, hold, redraw: host.redraw,
      toggle: () => setPlaying(!playing),
      restart() { reset(); return setPlaying(true); },
      toggleView: host.config.detailCamera && (() => {
        close = !close;
        host.transitionCamera(close ? host.config.detailCamera : host.config.camera);
        return close;
      }),
    });
    setPlaying(true);
  }

  function updateVisual() {
    mj.mj_forward(model, data);
    displayPose();
    const qpos = data.qpos;
    let maxFingerDeflection = 0;
    for (const [address, reference] of springs) maxFingerDeflection = Math.max(maxFingerDeflection, Math.abs(qpos[address] - reference));
    const time = tick * timestep;
    status = { time, phase: time % period, maxFingerDeflection, ...contactLoads(mj, model, data, force, metadata, projection.snapshot(data)) };
    publish();
    return status;
  }

  function rewind() {
    tick = key = remaining = 0;
    mj.mj_resetData(model, data);
    data.qpos.set(initialQpos);
    data.ctrl.set(controls[0]);
  }

  function step() {
    const phase = (tick * timestep) % period;
    if (phase < times[key]) key = 0;
    while (key + 2 < times.length && times[key + 1] <= phase) key++;
    const blend = (phase - times[key]) / (times[key + 1] - times[key]);
    const start = controls[key], end = controls[key + 1], target = data.ctrl;
    for (let i = 0; i < target.length; i++) target[i] = start[i] + (end[i] - start[i]) * blend;
    mj.mj_step(model, data);
    tick++;
  }

  function reset() {
    if (disposed) return status;
    revision++;
    seeking = false;
    rewind();
    return updateVisual();
  }

  function advance(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError(msg.highFive.invalidStep);
    if (disposed || seeking) return status;
    remaining += seconds;
    const steps = Math.floor(remaining / timestep + 1e-9);
    if (!steps) return status;
    remaining = Math.max(0, remaining - steps * timestep);
    for (let i = 0; i < steps; i++) step();
    return updateVisual();
  }

  async function seek(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError(msg.highFive.invalidTime);
    if (disposed) throw new DOMException(msg.highFive.closed, 'AbortError');
    const request = ++revision;
    seeking = true;
    try {
      rewind();
      const target = Math.floor(seconds / timestep + 1e-9);
      while (tick < target) {
        const start = performance.now();
        do { step(); } while (tick < target && performance.now() - start < 10);
        if (tick < target) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (revision !== request) throw new DOMException(msg.highFive.canceled, 'AbortError');
        }
      }
      remaining = Math.max(0, seconds - tick * timestep);
      return updateVisual();
    } finally { if (revision === request) seeking = false; }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    revision++;
    panel?.dispose();
    panel = host = null;
    force.delete();
    data.delete();
    model.delete();
  }

  try { reset(); }
  catch (error) { force.delete(); data.delete(); throw error; }
  const configuration = { ...simulationConfiguration(model, {}), drive: msg.highFive.impedance };
  return { duration: period, timestep, configuration, get status() { return status; }, attach, mount, reset, advance, seek, dispose };
}

export async function prepareDynamics(downloads, sceneKey, visual) {
  const resources = dynamicsResources(sceneKey);
  const [, modelKey, metadataKey] = resources;
  try {
    const [mj, [bytes, json]] = await Promise.all([initMujoco(downloads), downloads.load([modelKey, metadataKey])]);
    const metadata = JSON.parse(new TextDecoder().decode(json));
    const vfs = new mj.MjVFS();
    let model;
    try {
      vfs.addBuffer('dynamics.mjb', bytes);
      model = mj.MjModel.mj_loadModel('dynamics.mjb', vfs);
    } finally { vfs.delete(); }
    if (!model) throw new Error(msg.highFive.failed);
    try { return createDynamics(mj, model, metadata, visual); }
    catch (error) { model.delete(); throw error; }
  } finally { downloads.release(resources); }
}
