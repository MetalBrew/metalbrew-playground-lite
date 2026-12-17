import { strToU8, zipSync } from 'fflate';
import { packageVersion } from '../../../src/scenes/D01_motion_generation/studio/package-format.js';
import { manifest } from '../../../src/scenes/resources.js';

export function packPreset({ source, report, npz, music, speech, audio, mix }) {
  const resources = {};
  for (const filename of ['physics.mjb', 'physics.json']) {
    const key = 'scenes/D01_motion_generation/' + filename;
    resources[key] = new URL(manifest[key].url).searchParams.get('asset');
  }
  const metadata = { version: packageVersion, resources, report, speech, music };
  return zipSync({
    'preset.json': strToU8(JSON.stringify(metadata)),
    'motion.json': strToU8(JSON.stringify(JSON.parse(source))),
    'motion.npz': [npz, { level: 0 }],
    ...(audio ? { 'speech.flac': [audio, { level: 0 }] } : {}),
    ...(mix ? { 'mix.flac': [mix, { level: 0 }] } : {}),
  }, { mtime: new Date(2000, 0, 1) });
}
