import { createTrace } from './debug.js';

const key = 'metalbrew.agentDebug';
export let agentDebug = false;
let generation = 0;

export function startDebug(chat) {
  const current = generation;
  return createTrace(
    chat,
    () => true,
    () => agentDebug && current === generation,
  );
}

export function setAgentDebug(enabled) {
  agentDebug = enabled;
  try {
    localStorage.setItem(key, String(enabled));
  } catch {}
  generation++;
}

try {
  if (localStorage.getItem(key) === 'true') void setAgentDebug(true);
} catch {}
