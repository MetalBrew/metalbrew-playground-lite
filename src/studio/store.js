import { msg } from '../language.js';
import { checkSpeech, packageVersion } from './speech-data.js';
import { randomUUID } from '../uuid.js';

export const studioState = { actions: [], playlist: [], sessions: [], drafts: new Map(), selected: null, session: null, panel: 'none', initialized: false };

export function commitMotion({ source, result, name, actionId = '', baseVersion = 0, speech }) {
  name = String(name).trim();
  if (!name || name.length > 60) throw new Error(msg.studio.nameLength);
  const previous = actionId ? studioState.actions.find((a) => a.id === actionId) : null;
  if (actionId && (!previous || previous.readonly || previous.metadata.version !== baseVersion)) throw new Error(msg.studio.invalidTarget);
  if (studioState.actions.some((a) => a.id !== actionId && a.metadata.name === name)) throw new Error(msg.studio.duplicate);
  if (!result.report.passed) throw new Error(msg.studio.validationFailed);
  const dialogue = speech === undefined
    ? (result.metadata?.speech ? { meta: result.metadata.speech, audio: result.audio } : previous?.metadata.speech ? { meta: previous.metadata.speech, audio: previous.audio } : null)
    : speech;
  checkSpeech(dialogue?.meta, dialogue?.audio, result.report.metrics.duration);
  const now = new Date().toISOString(), id = previous?.id || randomUUID();
  const action = { id, source, positions: Float64Array.from(result.positions), npz: Uint8Array.from(result.npz), loop: result.loop, audio: dialogue?.audio ?? null, report: result.report, metadata: { id, name, version: previous ? previous.metadata.version + 1 : 1, createdAt: previous?.metadata.createdAt || now, updatedAt: now, mode: result.mode || 'script', robot: result.robot ?? result.metadata?.robot, modelVersion: result.modelVersion ?? result.metadata?.modelVersion, interfaceVersion: packageVersion, ...(dialogue ? { speech: dialogue.meta } : {}), validation: result.report } };
  if (previous) studioState.actions.splice(studioState.actions.indexOf(previous), 1, action); else studioState.actions.unshift(action);
  return action;
}

export function uniqueName(base) {
  base = base.slice(0, 54);
  let name = base, number = 2;
  while (studioState.actions.some((a) => a.metadata.name === name)) name = `${base} ${number++}`;
  return name;
}
