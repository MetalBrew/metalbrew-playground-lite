import { msg } from './language.js';
import loadMujoco from '@mujoco/mujoco';

export function simulationConfiguration(model, metadata) {
  return {
    timestep: model.opt.timestep,
    solver: ['PGS', 'CG', 'Newton'][model.opt.solver],
    integrator: ['Euler', 'RK4', 'implicit', 'implicitfast', 'discrete'][model.opt.integrator],
    iterations: model.opt.iterations,
    drive: metadata.servo_a?.length ? msg.engine.servo : metadata.motion_eq?.length ? msg.engine.constrained : msg.engine.torque,
  };
}

export async function initMujoco(downloads) {
  const [wasmBinary] = await downloads.load(['mujoco']);
  return loadMujoco({ wasmBinary });
}
