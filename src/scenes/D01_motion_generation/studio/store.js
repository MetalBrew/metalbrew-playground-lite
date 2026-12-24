import { msg } from '../../../locales/index.js';
import { checkSpeech } from './speech-data.js';
import { packageVersion } from './package-format.js';
import { randomUUID } from '../../../authoring/uuid.js';

export const studioState = { actions: [], playlist: [], selected: null, panel: 'none' };

export function soundBlob(bytes) {
  return bytes && new Blob([bytes], { type: 'audio/flac' });
}

async function prepareSound(input, runtime) {
  const { result, actionId, speech } = input;
  const previous = studioState.actions.find((a) => a.id === actionId);
  const music = input.music === undefined ? previous?.music : input.music;
  if (!music) return input;
  const duration = result.report.metrics.duration;
  if (music === previous?.music && speech === undefined && duration === previous.report.metrics.duration) {
    return { ...input, result: { ...result, sound: previous.sound } };
  }
  const audio = speech === undefined ? previous?.audio : speech?.audio;
  const track =
    music.samples && Math.abs(music.samples.length / (2 * music.sampleRate) - duration) <= 0.001
      ? music
      : await runtime.call('music', { ...music.meta, duration });
  const { samples, ...details } = track;
  const mix = await runtime.call('mix', { music: track, audio, duration });
  return { ...input, music: details, result: { ...result, mix } };
}

export async function deliverMotion(input, runtime, signal) {
  const prepared = await prepareSound(input, runtime);
  signal?.throwIfAborted();
  return commitMotion(prepared);
}

export function commitMotion({
  source,
  result,
  name,
  actionId = '',
  version = 1,
  speech,
  music,
  scripts,
  newId,
}) {
  name = String(name).trim();
  if (!name || name.length > 60) throw new Error(msg.studio.nameLength);
  const previous = actionId ? studioState.actions.find((a) => a.id === actionId) : null;
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('Invalid version');
  if (studioState.actions.some((a) => a.id !== actionId && a.metadata.name === name))
    throw new Error(msg.studio.duplicate);
  if (!result.report.passed) throw new Error(msg.studio.validationFailed);
  const dialogue =
    speech === undefined
      ? result.metadata?.speech
        ? { meta: result.metadata.speech, audio: result.audio }
        : previous?.metadata.speech
          ? { meta: previous.metadata.speech, audio: previous.audio }
          : null
      : speech;
  checkSpeech(dialogue?.meta, dialogue?.audio, result.report.metrics.duration);
  const now = new Date().toISOString(),
    id = previous?.id ?? newId ?? randomUUID();
  const action = {
    id,
    source,
    positions: result.positions,
    npz: result.npz,
    loop: result.loop,
    audio: dialogue?.audio ?? null,
    report: result.report,
    metadata: {
      id,
      name,
      version,
      createdAt: previous?.metadata.createdAt || now,
      updatedAt: now,
      robot: result.robot ?? result.metadata?.robot,
      modelVersion: result.modelVersion ?? result.metadata?.modelVersion,
      interfaceVersion: packageVersion,
      ...(dialogue ? { speech: dialogue.meta } : {}),
      validation: result.report,
    },
  };
  if (music === undefined) music = result.music ?? previous?.music;
  if (music) {
    action.music = music;
    action.metadata.music = music.meta;
  }
  action.mix = result.mix ?? (result.sound ? previous?.mix : undefined);
  action.sound = result.sound ?? soundBlob(result.mix ?? action.audio);
  const history = scripts ?? result.metadata?.scripts ?? previous?.metadata.scripts ?? [];
  if (history.length) action.metadata.scripts = history;
  const effects = result.metadata?.effects ?? previous?.metadata.effects;
  if (!dialogue && !music && effects) {
    action.metadata.effects = effects;
    action.sound ??= previous?.sound;
  }
  if (previous) studioState.actions.splice(studioState.actions.indexOf(previous), 1, action);
  else studioState.actions.unshift(action);
  return action;
}

export function uniqueName(base) {
  base = base.trim().slice(0, 60);
  let name = base,
    number = 2;
  while (studioState.actions.some((a) => a.metadata.name === name)) {
    const suffix = ` ${number++}`;
    name = base.slice(0, 60 - suffix.length).trimEnd() + suffix;
  }
  return name;
}
