import { onboardIntrinsics } from './intrinsics.js';
import { msg } from '../locales/index.js';

export function deviceRoutes(permissionFor, active) {
  const routes = new Map();
  function releaseRemote(route) {
    if (!route) {
      routes.forEach(releaseRemote);
      return;
    }
    if (!route.lease) return;
    const { id } = route.lease;
    route.lease = null;
    route.device.release(id);
  }
  function closeRoutes() {
    releaseRemote();
    for (const route of routes.values()) route.port.close();
    routes.clear();
  }
  function connectRoute(device) {
    const { port1, port2 } = new MessageChannel();
    const route = { device, port: port1 };
    routes.set(device, route);
    port1.onmessage = ({ data }) => remoteMessage(route, data);
    return { info: { ...device.info, id: device.id }, model: device.model, state: device.state, port: port2 };
  }
  async function remoteMessage(route, data) {
    const { port, device } = route;
    const { session } = data;
    const grant = permissionFor(session);
    const owns = () => route.lease?.session === session;
    const authorized = (lease) => active() && grant?.allowed(device) && owns() && route.lease.id === lease;
    const current = () => routes.get(device) === route;
    if (!current()) return;
    if (data.type === 'remote-release') {
      if (owns() && route.lease.id === data.lease) releaseRemote(route);
    } else if (data.type === 'remote-command') {
      if (authorized(data.value.lease)) device.connection.command(data.value);
    } else if (data.type === 'remote-request') {
      const control = data.op !== 'camera' && data.op !== 'lift';
      let attempt;
      try {
        if (data.op === 'lift' && !authorized(data.args.lease)) throw Error('REAL control not authorized');
        if (control) {
          if (
            data.op !== 'acquire' ||
            !(await grant?.acquire(device, data)) ||
            !current() ||
            !grant?.allowed(device) ||
            !active()
          )
            throw Error('REAL control not authorized');
          attempt = grant.signal;
        }
        const result = control
          ? await device.acquire(data.args, () => !attempt.aborted && current() && active())
          : await device.connection.request(data.op, data.args);
        if (control) {
          if (device.lease !== result.lease) throw Error(msg.robot.ended);
          route.lease = { session, id: result.lease };
          if (attempt.aborted || !current() || !active()) {
            releaseRemote(route);
            throw Error('REAL control interrupted');
          }
        }
        if (current())
          port.postMessage(
            {
              type: 'remote-result',
              request: data.request,
              result:
                data.op === 'camera' && data.args.preview && result
                  ? { ...result, intrinsics: onboardIntrinsics(device.info.id, data.args.name) }
                  : result,
            },
            result?.jpeg && !data.args.preview ? [result.jpeg.buffer] : [],
          );
      } catch (error) {
        if (current())
          port.postMessage({ type: 'remote-result', request: data.request, error: error.message });
      }
    }
  }
  function interruptOwned(stop) {
    const sessions = new Set();
    for (const { lease } of routes.values()) if (lease) sessions.add(lease.session);
    sessions.forEach(stop);
  }
  return { routes, releaseRemote, closeRoutes, connectRoute, interruptOwned };
}
