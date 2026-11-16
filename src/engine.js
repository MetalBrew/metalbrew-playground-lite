import loadMujoco from '@mujoco/mujoco';

export async function initMujoco(downloads) {
  const [wasmBinary] = await downloads.load(['mujoco']);
  return loadMujoco({ wasmBinary });
}
