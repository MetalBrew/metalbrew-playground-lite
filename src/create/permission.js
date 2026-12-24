export function createPermission(confirm, interrupt) {
  let mode = 'read',
    run;
  const end = () => {
    run?.controller.abort();
    run = undefined;
  };
  const set = (next) => {
    if (!['read', 'ask', 'full'].includes(next)) throw Error('Unknown access level');
    const active = run?.agent;
    if (active) end();
    mode = next;
    if (active) interrupt();
  };
  return {
    get signal() {
      return run?.controller.signal;
    },
    get mode() {
      return mode;
    },
    set,
    revoke() {
      set('read');
    },
    begin(owner, source, device) {
      end();
      run = {
        agent: owner === 'agent' || owner === 'rua',
        rua: owner === 'rua',
        source,
        grants: new Map([].concat(device).map((item) => [item, {}])),
        controller: new AbortController(),
      };
    },
    end,
    async acquire(device, request) {
      const current = run;
      const grant = current?.grants.get(device);
      if (!grant) return false;
      if (!current.agent || current.rua || mode === 'full') grant.allowed = true;
      else if (mode === 'ask' && !grant.decision) {
        grant.decision = confirm(
          device.id + ' · ' + device.info.id,
          current.source,
          request,
          current.controller.signal,
        );
      }
      if (grant.decision) grant.allowed = await grant.decision;
      return current === run && !!grant.allowed;
    },
    allowed(device) {
      return !!run?.grants.get(device)?.allowed;
    },
  };
}
