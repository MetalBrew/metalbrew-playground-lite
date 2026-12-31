import { onboardIntrinsics } from './intrinsics.js';
import { msg } from '../locales/index.js';

export function deviceRoutes(permissionFor, active) {
  const routes = new Map();
  function releaseRemote(route, cancel = true) {
    if (!route.session) return route.device.pending;
    route.session = null;
    if (route.device.running && !route.device.stopping) return route.device.change('commit', { cancel });
  }
  function closeRoutes() {
    for (const route of routes.values()) {
      releaseRemote(route)?.catch(reportError);
      route.port.close();
    }
    routes.clear();
  }
  function connectRoute(device) {
    const { port1, port2 } = new MessageChannel();
    const route = { device, port: port1 };
    routes.set(device, route);
    port1.onmessage = ({ data }) => remoteMessage(route, data);
    return {
      info: { ...device.info, id: device.id },
      model: device.model,
      state: device.state,
      port: port2,
    };
  }
  async function remoteMessage(route, data) {
    const { port, device } = route;
    const { session } = data;
    const grant = permissionFor(session);
    const current = () => routes.get(device) === route;
    if (!current()) return;
    if (data.type === 'remote-command') {
      if (
        session &&
        session === route.session &&
        grant?.allowed(device) &&
        active() &&
        device.running &&
        !device.stopping
      )
        device.connection.command({ ...data.value, run: device.run });
    } else if (data.type === 'remote-request') {
      try {
        let result;
        if (data.op === 'camera') result = await device.connection.request('camera', data.args);
        else if (data.op === 'snapshot') {
          const { run, config } = device;
          if (run && Object.values(config).some((joint) => joint.transitioning)) {
            const snapshot = await device.connection.request('snapshot', { run });
            if (device.config === config) device.config = snapshot.config;
          }
          result = device.running ? device.config : null;
        } else if (data.op === 'commit') {
          if (session && session === route.session) await releaseRemote(route, data.args.cancel);
          else await device.pending;
          result = true;
        } else if (data.op === 'lift') {
          if (!session || session !== route.session || !grant?.allowed(device)) throw Error(msg.robot.ended);
          result = await device.change('lift', data.args);
        } else {
          if (
            !['start', 'configure'].includes(data.op) ||
            route.session ||
            !(await grant?.acquire(device, data))
          )
            throw Error('REAL control not authorized');
          const signal = grant.signal;
          const valid = () => current() && signal && !signal.aborted && grant.allowed(device) && active();
          if (!valid()) throw Error(msg.robot.ended);
          result = await device.enter();
          if (!valid()) throw Error(msg.robot.ended);
          if (data.op === 'configure') result = await device.change('configure', data.args);
          else route.session = session;
        }
        if (current())
          port.postMessage(
            {
              type: 'remote-result',
              request: data.request,
              result:
                data.op === 'camera' && result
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
    for (const { session } of routes.values()) if (session) sessions.add(session);
    sessions.forEach(stop);
  }
  return { routes, releaseRemote, closeRoutes, connectRoute, interruptOwned };
}
