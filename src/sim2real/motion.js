import { msg } from '../locales/index.js';
import { mobileDevice } from '../ui/mobile-layout.js';
import { createRobotPanel } from './panel.js';
import { createMotionSession } from './motion-session.js';

let panel, session, active, parked;

function updateMode() {
  panel?.updateMode(session);
  if (parked) parked.firstElementChild.textContent = session?.returning ? msg.robot.returning : msg.robot.parked;
}

function change(device) {
  const returning = session?.returning;
  session?.dispose();
  session = null;
  if (device) {
    session = createMotionSession({ connection: device.connection, ...device.model, change: updateMode });
    session.attach(active);
  } else {
    parked?.remove();
    parked = null;
    active?.disconnect(returning);
    updateMode();
    if (!active) panel = null;
  }
}

function park() {
  panel.detach();
  parked = document.createElement('div');
  parked.dataset.languageGroup = 'robot';
  parked.className = 'sim2real-parked glass';
  const label = document.createElement('span'), button = document.createElement('button');
  button.type = 'button';
  button.textContent = msg.robot.disconnect;
  button.onclick = async () => {
    button.disabled = true;
    await panel.disconnect();
    button.disabled = false;
    if (session) label.textContent = msg.robot.disconnectFailed;
  };
  parked.append(label, button);
  document.body.append(parked);
  session.detach();
  updateMode();
}

export function createMotionStream(scene) {
  function dispose() {
    if (active !== scene) return;
    active = null;
    if (session) park();
    else {
      panel.dispose();
      panel = null;
    }
  }
  return {
    get tracking() { return active === scene && !!session?.tracking; },
    get returning() { return active === scene && !!session?.returning; },
    mount(interaction, host) {
      const url = new URL(location.href);
      const code = url.searchParams.get('pair')?.toUpperCase();
      const pairing = /^[A-Z0-9]{4}$/.test(code || '') ? { code, address: url.searchParams.get('address') } : null;
      if (pairing) {
        url.searchParams.delete('pair');
        url.searchParams.delete('address');
        history.replaceState(history.state, '', url);
      }
      if (mobileDevice && !pairing && !session) return;
      active = scene;
      if (session) {
        parked?.remove();
        parked = null;
        panel.mount(interaction, host);
        session.attach(scene);
      } else {
        panel = createRobotPanel({
          interaction, host, motion: true, change, pairing,
          prepare: () => active.prepare(),
          switchMode: (real) => session?.switchMode(real),
        });
      }
    },
    send(frame) {
      if (active === scene) session?.send(frame);
    },
    reset() {
      if (active !== scene || !session) return false;
      session.reset();
      return true;
    },
    suspend() {
      if (active === scene && session) scene.pause();
      dispose();
    },
    dispose,
  };
}

window.addEventListener('languagechange', updateMode);
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  session?.dispose();
  session = null;
  parked?.remove();
  parked = null;
  panel?.dispose();
  panel = null;
  active = null;
});
