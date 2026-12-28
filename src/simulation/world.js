import { bindWorld } from './references.js';

export function stepWorld(mj, runtime) {
  const { model, data } = runtime;
  runtime.extension.beforeStep?.(runtime);
  mj.mj_step(model, data);
  if (runtime.extension.step) {
    mj.mj_kinematics(model, data);
    runtime.extension.step(runtime);
  }
}

export function updateStatus(runtime, status) {
  Object.assign(status, runtime.extension.status?.(runtime, status));
}

export function resetObjects({ meta, data }) {
  for (const i of meta.object_q) data.qpos[i] = meta.initial.qpos[i];
  for (const i of meta.object_v) data.qvel[i] = data.qacc_warmstart[i] = 0;
}

export async function createSceneWorld(
  mj,
  downloads,
  environment,
  model,
  data,
  instances,
  extension,
  prepare,
) {
  const { physics } = environment;
  const meta = bindWorld(mj, model, physics, instances, extension);
  const runtime = {
    model,
    data,
    meta,
    extension,
    instances,
    resources: physics.resources,
    name: environment.scene,
    rate: 1,
    layout: 0,
    stable: Array(5).fill(NaN),
    hands: meta.hand_a.map((row) => row.map(() => 0)),
    targets: structuredClone(meta.targets),
  };
  prepare?.(runtime, meta);
  await extension.initialize?.(runtime, downloads);
  return {
    runtime,
    reset(initial = false) {
      mj.mj_resetData(model, data);
      for (const [key, values] of Object.entries(meta.initial ?? {})) {
        const row = values.flat();
        if (row.length === data[key].length) data[key].set(row);
      }
      extension.reset?.(runtime, false, initial);
      mj.mj_forward(model, data);
      extension.resetAfter?.(runtime);
    },
    control(input) {
      if (input.type === 'reset' && input.objectsOnly && meta.object_q) {
        resetObjects(runtime);
        extension.reset?.(runtime, true, false);
        mj.mj_forward(model, data);
        extension.resetAfter?.(runtime);
        return;
      }
      extension.message?.(runtime, input);
    },
    stepWorld() {
      meta.hand_a.forEach((row, side) =>
        row.forEach((a, i) => {
          runtime.hands[side][i] = data.ctrl[a];
        }),
      );
      stepWorld(mj, runtime);
    },
    afterSteps(elapsed) {
      extension.afterSteps?.(runtime);
      extension.control?.(runtime, elapsed);
    },
    dispose() {
      extension.dispose?.(runtime);
    },
  };
}
