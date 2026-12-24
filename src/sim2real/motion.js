import { msg } from '../locales/index.js';
import { mobileDevice } from '../ui/mobile-layout.js';
import { createRobotPanel } from './panel.js';
import { createMotionSession } from './motion-session.js';

let panel, session, active, parked;
const sessions = new Map();

function updateMode() {
  panel?.updateMode(session);
  if (parked)
    parked.firstElementChild.textContent = session?.returning ? msg.robot.returning : msg.robot.parked;
}

function change(device, reason, paired) {
  const returning = session?.returning;
  for (const [item, stream] of sessions) {
    if (paired.includes(item)) continue;
    stream.dispose();
    sessions.delete(item);
  }
  if (device) {
    if (session === sessions.get(device) && session) return;
    if (session) {
      active?.pause();
      session.detach();
    }
    if (!sessions.has(device))
      sessions.set(
        device,
        createMotionSession({
          connection: device.connection,
          ...device.model,
          change: updateMode,
        }),
      );
    session = sessions.get(device);
    if (active) session.attach(active);
    else updateMode();
  } else {
    session = null;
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
  const label = document.createElement('span'),
    button = document.createElement('button');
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
    get connected() {
      return sessions.size > 0;
    },
    get tracking() {
      return active === scene && !!session?.tracking;
    },
    get returning() {
      return active === scene && !!session?.returning;
    },
    openConnection() {
      panel.open();
    },
    mount(interaction, host) {
      const url = new URL(location.href);
      const code = url.searchParams.get('pair')?.toUpperCase();
      const pairing = /^[A-Z0-9]{4}$/.test(code || '')
        ? { code, address: url.searchParams.get('address') }
        : null;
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
          interaction,
          host,
          motion: true,
          change,
          pairing,
          prepare: () => active.prepare(),
          switchMode: (real) => session?.switchMode(real),
        });
      }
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
  for (const stream of sessions.values()) stream.dispose();
  sessions.clear();
  session = null;
  parked?.remove();
  parked = null;
  panel?.dispose();
  panel = null;
  active = null;
});
