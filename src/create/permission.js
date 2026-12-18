// Only the main thread can grant a lease. No worker-provided owner or permission is trusted.
export function createPermission(confirm, interrupt) {
  let mode = 'read', run;
  const end = () => {
    run?.controller.abort();
    run = undefined;
  };
  const set = next => {
    if (!['read', 'ask', 'full'].includes(next)) throw Error('Unknown access level');
    const active = run?.agent;
    if (active) end();
    mode = next;
    if (active) interrupt();
  };
  return {
    get signal() { return run?.controller.signal; },
    get mode() { return mode; },
    set, revoke() { set('read'); },
    begin(owner, source, device) {
      end();
      run = { agent: owner === 'agent', source, device, controller: new AbortController() };
    },
    end,
    async acquire(device, request) {
      const current = run;
      if (!current || current.device !== device) return false;
      if (!current.agent || mode === 'full') current.allowed = true;
      else if (mode === 'ask' && !current.decision) {
        current.decision = confirm(device.info.id, current.source, request, current.controller.signal);
      }
      if (current.decision) current.allowed = await current.decision;
      return current === run && !!current.allowed;
    },
    allowed(device) { return !!run?.allowed && run.device === device; },
  };
}
