import loadMujoco from '@mujoco/mujoco';

export function simulationConfiguration(model, metadata) {
  return {
    timestep: model.opt.timestep,
    solver: ['PGS', 'CG', 'Newton'][model.opt.solver],
    integrator: ['Euler', 'RK4', 'implicit', 'implicitfast', 'discrete'][model.opt.integrator],
    iterations: model.opt.iterations,
    drive: metadata.servo_a?.length ? '有限力矩位置伺服' : metadata.motion_eq?.length ? '约束位置控制' : '力矩控制',
  };
}

export async function initMujoco(downloads) {
  const [wasmBinary] = await downloads.load(['mujoco']);
  return loadMujoco({ wasmBinary });
}
