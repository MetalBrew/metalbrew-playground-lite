import { unzipSync, strFromU8 } from 'fflate';
import { Downloads, manifest } from '../../resources.js';
import { msg } from '../../../locales/index.js';
import { packageVersion } from './package-format.js';
import { formatDirect } from './direct.js';

const downloads = new Downloads(() => {});
self.onmessage = async ({ data: { id, key, width } }) => {
  try {
    const [bytes] = await downloads.load([key]);
    const files = unzipSync(bytes);
    const { version, resources, report, speech, music } = JSON.parse(strFromU8(files['preset.json']));
    if (version !== packageVersion || !report.passed) throw new Error(msg.studio.mismatch);
    const revalidate = Object.entries(resources).some(([path, hash]) =>
      new URL(manifest[path].url).searchParams.get('asset') !== hash);
    // Our offline compiler emits little-endian, row-major float64 NPY v1 arrays.
    const npz = files['motion.npz'];
    const array = unzipSync(npz, { filter: file => file.name === 'joint_pos.npy' })['joint_pos.npy'];
    const offset = 10 + new DataView(array.buffer, array.byteOffset).getUint16(8, true);
    if (array[6] !== 1 || array.length - offset !== report.metrics.frames * width * 8) throw new Error(msg.studio.mismatch);
    const positions = new Float64Array(array.buffer, array.byteOffset + offset);
    const motion = JSON.parse(strFromU8(files['motion.json']));
    const audio = files['speech.flac'], mix = files['mix.flac'];
    const result = { revalidate, source: formatDirect(motion), loop: motion.loop, report, positions, npz, music, audio, mix, speech };
    self.postMessage({ id, result }, [positions.buffer, npz.buffer, audio?.buffer, mix?.buffer].filter(Boolean));
  } catch (error) { self.postMessage({ id, error: error.message }); }
  finally { downloads.release([key]); }
};
