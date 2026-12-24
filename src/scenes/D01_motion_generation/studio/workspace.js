import { adaptSource } from './direct.js';
import { msg } from '../../../locales/index.js';
import { speechTiming, speechScript } from './speech-data.js';
import { studioState as state, deliverMotion } from './store.js';

export const folder = (id) => 'actions/' + id + '/';
export const motionPath = (id) => folder(id) + 'motion.json';
const json = (value) => JSON.stringify(value, null, 2);

export function saveMotion(project, action, origin, overwrite = true) {
  const { id, source, metadata, npz, report, audio, music } = action;
  const changes = new Map();
  function put(name, data) {
    const path = folder(id) + name;
    if (!overwrite && project.files.has(path)) return;
    changes.set(path, typeof data === 'string' || data instanceof Uint8Array ? data : json(data));
  }
  put('motion.json', source);
  put('metadata.json', metadata);
  put('validation.json', report);
  put('motion.npz', npz);
  if (origin === 'retarget') return project.apply(changes);
  put('speech.flac', audio ?? undefined);
  put('mix.flac', action.mix ?? undefined);
  put('speech.json', metadata.speech && speechTiming(metadata.speech));
  put('synthesize_speech.json', metadata.speech && { lines: speechScript(metadata.speech) });
  put('song.music.js', music?.meta.source);
  put('music.json', music?.timeline);
  put('score.json', music?.score);
  put('effects.json', metadata.effects);
  metadata.scripts?.forEach((code, i) => put('script-' + (i + 1) + '.py', code));
  project.apply(changes, origin);
}

export function motionRecord(project, id) {
  const source = project.files.get(motionPath(id));
  if (typeof source !== 'string') return;
  try {
    const metadata = JSON.parse(project.files.get(folder(id) + 'metadata.json'));
    if (
      typeof metadata.name !== 'string' ||
      !metadata.name.trim() ||
      metadata.name.length > 60 ||
      !Number.isSafeInteger(metadata.version) ||
      metadata.version < 1
    )
      return;
    if (
      metadata.scripts &&
      (!Array.isArray(metadata.scripts) || metadata.scripts.some((s) => typeof s !== 'string'))
    )
      return;
    return { id, metadata, source, audio: project.files.get(folder(id) + 'speech.flac') };
  } catch {}
}

export function restoreMotions(project, presets) {
  const rows = [];
  for (const path of project.files.keys()) {
    const id = /^actions\/([^/]+)\/metadata\.json$/.exec(path)?.[1];
    if (!id) continue;
    const record = motionRecord(project, id);
    if (!record || (presets.some((p) => p.id === id) && !record.metadata.updatedAt)) continue;
    rows.push(record);
  }
  state.actions = [...rows.reverse(), ...presets.filter((p) => !rows.some((r) => r.id === p.id))];
  state.selected = null;
  state.panel = 'none';
  state.playlist = [];
}

export async function rebuild(action, project, runtime, signal, robot) {
  const { id, metadata } = action;
  const current = project.files.get(motionPath(id));
  if (typeof current !== 'string') throw Error(msg.direct.draft);
  const originals = (project.state.view.motionSources ??= new Map());
  const prior = originals.get(id);
  const original = prior?.source === current ? prior.original : current;
  const source = adaptSource(original, robot);
  const result = await runtime.call('compile', { source });
  if (!result.report.passed) throw Error(JSON.stringify(result.report.errors).slice(0, 500));
  const song = project.files.get(folder(id) + 'song.music.js');
  const music =
    song &&
    (await runtime.call('music', {
      ...metadata.music,
      source: song,
      duration: result.report.metrics.duration,
    }));
  if (metadata.effects && !music && !metadata.speech) {
    result.mix = await runtime.call('mix', {
      duration: result.report.metrics.duration,
      effects: metadata.effects,
    });
  }
  signal.throwIfAborted();
  if (current !== project.files.get(motionPath(id)) || !state.actions.includes(action))
    throw Error(msg.studio.updated);
  if (source === original) originals.delete(id);
  else originals.set(id, { source, original });
  return deliverMotion(
    { actionId: id, version: metadata.version, source, result, name: metadata.name, music },
    runtime,
    signal,
  );
}
