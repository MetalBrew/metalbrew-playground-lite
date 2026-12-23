import { readArray } from '../../../authoring/numpy.js';
import { unzipSync, strFromU8 } from 'fflate';
import { Downloads, manifest } from '../../downloads.js';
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
    const npz = files['motion.npz'];
    const array = unzipSync(npz, { filter: file => file.name === 'joint_pos.npy' })['joint_pos.npy'];
    const positions = readArray(array, [report.metrics.frames, width]);
    const motion = JSON.parse(strFromU8(files['motion.json']));
    const audio = files['speech.flac'], mix = files['mix.flac'];
    const result = { revalidate, source: formatDirect(motion), loop: motion.loop, report, positions, npz, music, audio, mix, speech };
    self.postMessage({ id, result }, [positions.buffer, npz.buffer, audio?.buffer, mix?.buffer].filter(Boolean));
  } catch (error) { self.postMessage({ id, error: error.message }); }
  finally { downloads.release([key]); }
};
