import { adaptSource } from './direct.js';
import { msg } from '../../../locales/index.js';
import { speechTiming, speechScript } from './speech-data.js';
import { studioState as state, deliverMotion } from './store.js';
import { categories, inbox } from './library.js';

export const folder = ({ dir, id }) => dir + '/' + id + '/';
export const motionPath = (action) => folder(action) + 'motion.json';
const json = (value) => JSON.stringify(value, null, 2);

export function saveMotion(project, action, origin, overwrite = true) {
  action.dir ??= inbox(categories(project.files));
  const { source, metadata, npz, report, audio, music } = action;
  const changes = new Map();
  function put(name, data) {
    const path = folder(action) + name;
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

function motionRecord(project, action) {
  const { id, dir } = action;
  const source = project.files.get(motionPath(action));
  if (typeof source !== 'string') return;
  try {
    const metadata = JSON.parse(project.files.get(folder(action) + 'metadata.json'));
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
    return { id, dir, metadata, source, audio: project.files.get(folder(action) + 'speech.flac') };
  } catch {}
}

export function syncMotions(project, presets, reset = false) {
  if (reset) {
    state.selected = null;
    state.panel = 'none';
    state.playlist = [];
  }
  const previous = new Map(reset ? [] : state.actions.map((item) => [item.id, item]));
  const examples = new Map(presets.map((item) => [item.id, item]));
  const rows = new Map();
  const groups = categories(project.files);
  for (const group of groups) {
    const { dir } = group;
    for (const id of group.ids) {
      if (rows.has(id)) continue;
      const path = folder({ dir, id });
      const current = previous.get(id);
      const preset = project.files.has(path + 'preset.json') && examples.get(id);
      const record = motionRecord(project, { dir, id });
      // Keep the compiled source while the editor has a newer draft.
      let row;
      if (preset && !record?.metadata.updatedAt) row = preset;
      else if (
        current &&
        !current.example &&
        project.files.has(path + 'metadata.json') &&
        project.files.has(path + 'motion.json')
      ) {
        row = current;
        if (record) {
          row.metadata.name = record.metadata.name;
          row.metadata.version = record.metadata.version;
        }
      } else row = record;
      if (row) {
        row.dir = dir;
        rows.set(id, row);
      }
    }
  }
  state.actions = [...rows.values()].sort((a, b) =>
    String(b.metadata.createdAt ?? '').localeCompare(String(a.metadata.createdAt ?? '')),
  );
  return groups;
}

export async function rebuild(action, project, runtime, signal) {
  const { id, metadata } = action;
  const current = project.files.get(motionPath(action));
  if (typeof current !== 'string') throw Error(msg.direct.draft);
  const source = adaptSource(current);
  const result = await runtime.call('compile', { source });
  if (!result.report.passed) throw Error(JSON.stringify(result.report.errors).slice(0, 500));
  const song = project.files.get(folder(action) + 'song.music.js');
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
  if (current !== project.files.get(motionPath(action)) || !state.actions.includes(action))
    throw Error(msg.studio.updated);
  return deliverMotion(
    { actionId: id, version: metadata.version, source, result, name: metadata.name, music },
    runtime,
    signal,
  );
}
