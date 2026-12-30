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
    for (const { port, device } of routes.values()) {
      port.close();
      if (device.compensatedArm && !device.stopping && !device.releasing)
        device.holdPosition(device.compensatedArm).catch(() => device.idle());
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
    const owns = () => route.lease?.session === session;
    const authorized = (lease) => active() && grant?.allowed(device) && owns() && route.lease.id === lease;
    const current = () => routes.get(device) === route;
    if (!current()) return;
    if (data.type === 'remote-release') {
      if (owns() && route.lease.id === data.lease) releaseRemote(route);
    } else if (data.type === 'remote-command') {
      if (authorized(data.value.lease)) device.connection.command(data.value);
    } else if (data.type === 'remote-request') {
      const gravityCompensation = data.op === 'gravityCompensation';
      const hold = data.op === 'hold';
      const control = !hold && data.op !== 'camera' && data.op !== 'lift';
      let attempt;
      try {
        if (data.op === 'lift' && !authorized(data.args.lease)) throw Error('REAL control not authorized');
        if (control) {
          if (
            (data.op !== 'acquire' && !gravityCompensation) ||
            (gravityCompensation &&
              (!device.info.gravity_compensation || !['left', 'right'].includes(data.args.side))) ||
            !(await grant?.acquire(device, data)) ||
            !current() ||
            !grant?.allowed(device) ||
            !active()
          )
            throw Error('REAL control not authorized');
          attempt = grant.signal;
        }
        let result;
        if (hold) {
          if (!session || route.guiding !== session || data.args.side !== device.compensatedArm)
            throw Error('REAL control not authorized');
          result = await device.holdPosition(data.args.side);
          route.guiding = null;
        } else if (control) {
          result = await device.acquire(
            gravityCompensation ? { joints: data.args.joints } : data.args,
            () => !attempt.aborted && current() && active(),
          );
          if (device.lease !== result.lease) throw Error(msg.robot.ended);
          route.lease = { session, id: result.lease };
          if (attempt.aborted || !current() || !active()) {
            releaseRemote(route);
            throw Error('REAL control interrupted');
          }
          if (gravityCompensation) {
            route.lease = null;
            try {
              result = await device.release(result.lease, {
                lease: result.lease,
                compensatedArm: data.args.side,
              });
              if (result?.compensatedArm !== data.args.side) throw Error(msg.robot.ended);
              if (attempt.aborted || !current() || !active()) await device.holdPosition(data.args.side);
              else route.guiding = session;
            } catch (error) {
              device.idle();
              throw error;
            }
            if (!route.guiding) throw Error(msg.robot.ended);
          }
        } else result = await device.connection.request(data.op, data.args);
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
