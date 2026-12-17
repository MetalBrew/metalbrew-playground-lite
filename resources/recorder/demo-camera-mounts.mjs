import loadMujoco from '@mujoco/mujoco';
import { wristCameraMounts } from '../../src/simulation/wrist-camera-mounts.js';

export async function demoCameraMounts(bytes, metadata) {
  const mj = await loadMujoco();
  const file = '/scene.mjb';
  mj.FS.writeFile(file, bytes);
  const vfs = new mj.MjVFS();
  let model;
  try {
    model = mj.MjModel.mj_loadModel(file, vfs);
    if (!model) throw new Error('无法读取演示模型的腕部相机。');
    return wristCameraMounts(mj, model, metadata);
  } finally {
    model?.delete();
    vfs.delete();
    mj.FS.unlink(file);
  }
}
