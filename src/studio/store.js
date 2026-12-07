import { randomUUID } from '../uuid.js';

export const studioState = { actions: [], sessions: [], drafts: new Map(), selected: null, session: null, panel: 'none', initialized: false };

export function commitMotion({ source, result, name, actionId = '', baseVersion = 0 }) {
  name = String(name).trim();
  if (!name || name.length > 60) throw new Error('动作名称应为 1–60 个字符');
  const previous = actionId ? studioState.actions.find((a) => a.id === actionId) : null;
  if (actionId && (!previous || previous.readonly || previous.metadata.version !== baseVersion)) throw new Error('目标不存在、为只读示例或版本已变化，请重新读取动作');
  if (studioState.actions.some((a) => a.id !== actionId && a.metadata.name === name)) throw new Error('动作名称已存在，请使用其他名称');
  if (!result.report.passed) throw new Error('动作验证未通过');
  const now = new Date().toISOString(), id = previous?.id || randomUUID();
  const action = { id, source, positions: Float64Array.from(result.positions), npz: Uint8Array.from(result.npz), loop: result.loop, report: result.report, metadata: { id, name, version: previous ? previous.metadata.version + 1 : 1, createdAt: previous?.metadata.createdAt || now, updatedAt: now, mode: result.mode || 'script', robot: result.robot ?? result.metadata?.robot, modelVersion: result.modelVersion ?? result.metadata?.modelVersion, interfaceVersion: 1, validation: result.report } };
  if (previous) studioState.actions.splice(studioState.actions.indexOf(previous), 1, action); else studioState.actions.unshift(action);
  return action;
}

export function uniqueName(base) {
  base = base.slice(0, 54);
  let name = base, number = 2;
  while (studioState.actions.some((a) => a.metadata.name === name)) name = `${base} ${number++}`;
  return name;
}
