import { Downloads, manifest } from '../runtime.js';
import { normalizeLines } from './speech-data.js';

export function exampleSpeechFiles(scene, examples) {
  const ids = new Set(examples.filter((example) => example.speech).map((example) => example.variantOf ?? example.id));
  return [...ids].flatMap((id) => {
    const files = [`scenes/${scene}/speech/${id}.json`, `scenes/${scene}/speech/${id}.wav`];
    return files.every((key) => manifest[key]) ? files : [];
  });
}

export function createExampleSpeechLoader(scene, report) {
  const downloads = new Downloads(report);
  return {
    async load(example, synthesize) {
      if (!example.speech) return null;
      const [metadata, wav] = exampleSpeechFiles(scene, [example]);
      if (metadata && wav) {
        const [, audio] = await downloads.load([metadata, wav]);
        const meta = downloads.json(metadata);
        downloads.release([metadata, wav]);
        const source = normalizeLines(example.speech);
        if (source.length === meta.lines.length && source.every((line, index) => {
          const actual = meta.lines[index];
          return Object.entries(line).every(([key, value]) => JSON.stringify(actual[key]) === JSON.stringify(value));
        })) return { meta, audio };
      }
      return synthesize(example.speech);
    },
    dispose() { downloads.cancel(); },
  };
}
