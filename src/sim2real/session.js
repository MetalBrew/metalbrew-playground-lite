import { msg } from '../locales/index.js';
import { openRobot } from './connection.js';

export const pool = { devices: new Map() };

export function idleRobots() {
  for (const device of pool.devices.values()) device.idle();
}

export function openDevice() {
  const item = {
    connectionId: {},
    async acquire(args, current) {
      const previous = item.acquiring;
      if (item.compensatedArm && !item.releasing) throw Error(msg.robot.guiding);
      if (item.lease || previous?.current()) throw Error(msg.robot.active);
      if (previous?.request) {
        await Promise.allSettled([previous.request]);
        if (item.stopping || !current()) throw Error(msg.robot.ended);
        if (item.lease || item.acquiring) throw Error(msg.robot.active);
      }
      const attempt = (item.acquiring = { current });
      pool.listener?.refresh();
      try {
        if (item.stopping) await item.stopping;
        if (item.releasing) await item.releasing;
        if (item.acquiring !== attempt || !current() || item.compensatedArm) throw Error(msg.robot.ended);
        attempt.request = item.connection.request('acquire', args);
        const result = await attempt.request;
        if (item.acquiring !== attempt) throw Error(msg.robot.ended);
        item.running = true;
        item.lease = result.lease;
        if (!current()) {
          item.release(result.lease);
          throw Error(msg.robot.ended);
        }
        return result;
      } finally {
        if (item.acquiring === attempt) {
          item.acquiring = null;
          pool.listener?.refresh();
        }
      }
    },
    release(lease, final) {
      if (!lease || item.lease !== lease) return;
      item.lease = null;
      item.releasing = item.connection
        .request('release', final ?? { lease })
        .then((result) => {
          if (final?.compensatedArm) {
            if (result?.compensatedArm !== final.compensatedArm || !item.running || item.stopping)
              throw Error(msg.robot.ended);
            item.compensatedArm = result.compensatedArm;
          }
          return result;
        })
        .finally(() => {
          item.releasing = null;
          pool.listener?.refresh();
        });
      item.releasing.catch(report);
      return item.releasing;
    },
    async holdPosition(side) {
      if (item.releasing) await item.releasing;
      if (!side || item.compensatedArm !== side || !item.running || item.stopping)
        throw Error(msg.robot.ended);
      item.releasing = item.connection
        .request('hold', { side })
        .then((result) => {
          if (result !== true || !item.running) throw Error(msg.robot.ended);
          item.compensatedArm = null;
          return true;
        })
        .finally(() => {
          item.releasing = null;
          pool.listener?.refresh();
        });
      return item.releasing;
    },
    idle() {
      const { lease, acquiring, running, stopping } = item;
      const shouldExit = !stopping && (running || acquiring?.request);
      if (!acquiring && !shouldExit) return;
      item.acquiring = item.lease = null;
      if (shouldExit) {
        item.idleError = null;
        item.stopping = exit(acquiring?.request).finally(() => {
          item.stopping = null;
          pool.listener?.refresh();
        });
        item.stopping.catch((reason) => {
          item.idleError = reason;
          report(reason);
          pool.listener?.refresh();
        });
      }
      pool.listener?.control?.({ event: 'standby', lease, error: msg.robot.ended }, item);
      pool.listener?.refresh();
    },
  };
  async function exit(request) {
    if (request) {
      const [result] = await Promise.allSettled([request]);
      if (result.status === 'fulfilled') item.running = true;
    }
    if (item.releasing) await Promise.allSettled([item.releasing]);
    if (!item.running) return;
    await item.connection.request('exit');
    item.running = false;
    item.compensatedArm = null;
  }
  function report(reason) {
    if (pool.devices.has(item.connection)) pool.listener?.error(item.id + ' · ' + reason.message);
  }
  function standby() {
    item.acquiring = item.lease = null;
    item.idleError = null;
    item.compensatedArm = null;
    item.running = false;
    pool.listener?.refresh();
  }
  item.connection = openRobot({
    onState(value) {
      item.state = value;
      pool.listener?.state?.(value, item);
    },
    onControl(event) {
      if (event.lease && item.lease !== event.lease && (item.lease || event.event !== 'standby')) return;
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
