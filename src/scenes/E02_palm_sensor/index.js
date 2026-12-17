import { msg } from '../../locales/index.js';
import { Quaternion, Vector3 } from 'three';
import { loadModels, initMujoco, simulationConfiguration } from '../../simulation/engine.js';
import { dynamicsResources } from '../resources.js';
import { createHandContacts } from './contacts.js';
export { mountSimulationPanel } from './panel.js';

export const intro = () => `<h1>${msg.catalog.highFive}</h1><p>${msg.highFive.example}</p><p>${msg.highFive.instructions}</p>`;

function bindJoints(visual, joints) {
  return joints.map(({ node, qpos, rest, axis }) => {
    const object = visual.scene.getObjectByName(node);
    if (!object) throw new Error(msg.highFive.missingJoint(node));
    return { object, qpos, rest: new Quaternion().fromArray(rest), axis: new Vector3().fromArray(axis) };
  });
}

function createDynamics(mj, model, metadata, visual) {
  const { times, controls, initialQpos, period } = metadata;
  const timestep = model.opt.timestep;
  if (initialQpos.length !== model.nq || times.length < 2 || times.length !== controls.length ||
      times[0] !== 0 || times.at(-1) !== period || controls.some((row) => row.length !== model.nu)) {
    throw new Error(msg.highFive.mismatch);
  }
  let joints = visual ? bindJoints(visual, metadata.joints) : [];
  const contacts = createHandContacts(mj, model, metadata);
  const data = new mj.MjData(model);
  const rotation = new Quaternion();
  let tick = 0, remaining = 0, key = 0, revision = 0, seeking = false, disposed = false, status;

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

  function updateVisual() {
    mj.mj_forward(model, data);
    displayPose();
    const time = tick * timestep;
    status = { time, phase: time % period, ...contacts.read(data) };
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
          await (globalThis.scheduler?.yield?.() ?? new Promise(requestAnimationFrame));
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
    contacts.dispose();
    data.delete();
    model.delete();
  }

  try { reset(); }
  catch (error) { contacts.dispose(); data.delete(); throw error; }
  const configuration = { ...simulationConfiguration(model, {}), drive: msg.highFive.impedance };
  return { duration: period, timestep, configuration, get status() { return status; }, attach, reset, advance, seek, dispose };
}

export async function prepareDynamics(downloads, sceneKey, visual) {
  const resources = dynamicsResources(sceneKey);
  const [, modelKey, metadataKey] = resources;
  try {
    const [mj, [bytes, json]] = await Promise.all([initMujoco(downloads), downloads.load([modelKey, metadataKey])]);
    const metadata = JSON.parse(new TextDecoder().decode(json));
    const [model] = loadModels(mj, bytes, msg.highFive.failed);
    try { return createDynamics(mj, model, metadata, visual); }
    catch (error) { model.delete(); throw error; }
  } finally { downloads.release(resources); }
}
