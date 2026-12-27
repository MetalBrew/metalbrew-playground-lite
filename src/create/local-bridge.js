import { routeScene } from '../scenes/index.js';
import Check from '@icon-park/svg/es/icons/Check';
import Copy from '@icon-park/svg/es/icons/Copy';
import Close from '@icon-park/svg/es/icons/Close';
import { renderGlyph } from '../ui/lite-icons.js';
import { copyText } from '../ui/scene-controls.js';
import { msg } from '../locales/index.js';

const endpoint = 'http://127.0.0.1:17321/';
const preference = 'metalbrew.local-bridge';
const updates = new EventTarget();
export const bridgeId = 'local-bridge';
export const bridge = { enabled: false, connected: false, agent: null };
try {
  bridge.enabled = localStorage.getItem(preference) === 'true';
} catch {}
let connection, retry;

export function observeBridge(update) {
  updates.addEventListener('change', update);
  return () => updates.removeEventListener('change', update);
}

function notify() {
  updates.dispatchEvent(new Event('change'));
}

async function post(session, path, body, timeout = 25000) {
  const headers = { 'Content-Type': 'application/json' };
  if (session.key) headers.Authorization = 'Bearer ' + session.key;
  const response = await fetch(endpoint + path, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...body, scene: routeScene(new URLSearchParams(location.search)) ?? null }),
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: path === 'leave',
    signal: path === 'leave' ? undefined : AbortSignal.any([session.signal, AbortSignal.timeout(timeout)]),
  });
  if (!response.ok) throw Error('Bridge unavailable');
  return response.json();
}

function close(leave = true) {
  clearTimeout(retry);
  const old = connection;
  connection = undefined;
  if (leave && old?.key) void post(old, 'leave', {}).catch(() => {});
  old?.abort();
  bridge.agent = null;
  bridge.connected = false;
  notify();
}

export function enableBridge(enabled) {
  bridge.enabled = enabled;
  try {
    localStorage.setItem(preference, String(enabled));
  } catch {}
  if (!enabled) close();
  else {
    notify();
    void listen();
  }
}

async function answer(session, request) {
  const reply = { id: request.id };
  try {
    const { executeLocal } = await import('./local-tools.js');
    session.signal.throwIfAborted();
    reply.result = await executeLocal(request.tool, request.input, session.signal);
    if (JSON.stringify(reply).length > 95 * 1024 * 1024) throw Error('Result too large. Use smaller files.');
  } catch (error) {
    delete reply.result;
    reply.error = String(error.message || error);
  }
  if (connection === session) await post(session, 'result', reply, 60000);
}

async function listen() {
  if (!bridge.enabled || connection) return;
  const session = (connection = new AbortController());
  function fail() {
    if (connection !== session) return;
    if (session.key) close(false);
    else connection = undefined;
    if (bridge.enabled) retry = setTimeout(listen, 4000);
  }
  try {
    const result = await post(session, 'register', { version: 1 });
    if (connection !== session) return;
    if (!/^[a-f0-9]{64}$/.test(result.key)) throw Error('Bridge unavailable');
    session.key = result.key;
    while (connection === session) {
      const request = await post(session, 'next', {}, 90000);
      if (request.disconnected) return fail();
      if (!request.id || connection !== session) continue;
      if (!bridge.connected || bridge.agent !== request.agent) {
        bridge.agent = request.agent;
        bridge.connected = true;
        notify();
      }
      void answer(session, request).catch(fail);
    }
  } catch {
    fail();
  }
}

export function bridgeTitle() {
  return msg.settings.bridgeConnected.replace('{agent}', () => bridge.agent || msg.settings.bridgeLocal);
}

export function bridgePrompt() {
  const dev = import.meta.env.DEV && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(location.origin);
  const origin = dev ? location.origin : 'https://playground.metalbrew.ai';
  return msg.settings.bridgePrompt.replace('{url}', origin + '/bridge.md');
}

export async function copyBridgePrompt(button) {
  let copied = false;
  try {
    await copyText(bridgePrompt());
    copied = true;
  } catch {}
  const update = (icon, title) => {
    const label = button.classList.contains('cr-button') ? msg.settings.bridgeSend : msg.settings.bridgeCopy;
    button.querySelector('svg').outerHTML = renderGlyph(icon, 17, { strokeWidth: 3 });
    title ??= label;
    button.title = title;
    button.setAttribute('aria-label', title);
  };
  update(copied ? Check : Close, copied ? msg.settings.bridgeCopied : msg.ui.copyFailed);
  clearTimeout(button.copyTimer);
  button.copyTimer = setTimeout(() => update(Copy), 1600);
}

window.addEventListener('pagehide', () => close());
window.addEventListener('pageshow', listen);
if (bridge.enabled) void listen();
