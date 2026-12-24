const key = 'metalbrew.agentDebug';
export let agentDebug = false;
export let startDebug;

export async function setAgentDebug(enabled) {
  agentDebug = enabled;
  try {
    localStorage.setItem(key, String(enabled));
  } catch {}
  if (enabled) {
    const { createTrace } = await import('./debug.js');
    if (!agentDebug) return;
    const start = (chat) => createTrace(chat, () => startDebug === start);
    startDebug = start;
  } else startDebug = undefined;
  window.dispatchEvent(new Event('agent-debug-change'));
}

try {
  if (localStorage.getItem(key) === 'true') void setAgentDebug(true);
} catch {}
