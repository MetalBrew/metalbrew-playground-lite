import { msg } from '../locales/index.js';
import { openRobot } from './connection.js';

export const pool = { devices: new Map() };

export function idleRobots() {
  for (const device of pool.devices.values()) device.idle();
}

export function openDevice() {
  const item = {
    connectionId: {},
    get running() {
      return !!item.run;
    },
    async enter() {
      if (item.stopping) await item.stopping;
      if (item.pending) await item.pending;
      if (!item.run) {
        item.acquiring ??= item.connection
          .request('enter')
          .then(({ run, state, config, tools }) => {
            Object.assign(item, { run, state, config, tools });
          })
          .finally(() => {
            item.acquiring = null;
            pool.listener?.refresh();
          });
        pool.listener?.refresh();
        await item.acquiring;
      }
      if (!item.run || item.stopping) throw Error(msg.robot.ended);
      return { run: item.run, state: item.state, config: item.config, tools: item.tools };
    },
    async change(op, args = {}) {
      if (item.pending) await item.pending;
      if (!item.run || item.stopping) throw Error(msg.robot.ended);
      const run = item.run;
      const request = (item.pending = item.connection.request(op, { ...args, run }));
      try {
        const result = await request;
        if (item.run !== run) throw Error(msg.robot.ended);
        item.config = result.config;
        item.tools = result.tools;
        return result;
      } catch (error) {
        if (op === 'commit' && item.run === run) item.idle();
        throw error;
      } finally {
        if (item.pending === request) item.pending = null;
      }
    },
    idle() {
      if (item.stopping || (!item.acquiring && !item.run)) return;
      item.idleError = null;
      item.stopping = item.connection
        .request('exit')
        .then(standby)
        .catch((reason) => {
          item.idleError = reason;
          report(reason);
        })
        .finally(() => {
          item.stopping = null;
          pool.listener?.refresh();
        });
      pool.listener?.control?.({ event: 'standby', run: item.run, error: msg.robot.ended }, item);
      pool.listener?.refresh();
    },
  };
  function report(reason) {
    if (pool.devices.has(item.connection)) pool.listener?.error(item.id + ' · ' + reason.message);
  }
  function standby() {
    item.run = item.config = item.tools = null;
    item.idleError = null;
    pool.listener?.refresh();
  }
  item.connection = openRobot({
    onState(value) {
      item.state = value;
      pool.listener?.state?.(value, item);
    },
    onControl(event) {
      if (event.run && event.run !== item.run) return;
      if (event.event === 'standby') standby();
      pool.listener?.control?.(event, item);
    },
    onClose(reason) {
      standby();
      const paired = pool.devices.delete(item.connection);
      if (pool.selected === item) pool.selected = pool.devices.values().next().value;
      pool.listener?.closed(item, reason, paired);
    },
  });
  return item;
}

window.addEventListener('pagehide', (event) => {
  if (event.persisted) return idleRobots();
  pool.listener = null;
  for (const { connection } of pool.devices.values()) connection.close();
});
