import { appleMobile, harmony } from '../ui/device.js';
import { locale, msg } from '../locales/index.js';
import { renderSVG } from 'uqr';

export async function createPhonePairing(signal, mode) {
  const base = new URL('api/phone/', new URL(import.meta.env.BASE_URL, location.origin));
  const configResponse = await fetch(new URL('config', base), { signal });
  if (!configResponse.ok || !configResponse.headers.get('content-type')?.includes('application/json'))
    throw new Error(msg.phone.unavailable);
  const { origin } = await configResponse.json();
  const response = await fetch(new URL('rooms', base), {
    method: 'POST',
    signal,
    headers: { 'X-Playground-Language': locale },
  });
  const room = await response.json();
  if (!response.ok) throw new Error(room.error || msg.phone.startFailed);
  const url = new URL(`${import.meta.env.BASE_URL}phone/`, origin);
  url.searchParams.set('room', room.id);
  url.searchParams.set('lang', locale);
  if (mode) url.searchParams.set('mode', mode);
  url.hash = new URLSearchParams({ token: room.phoneToken }).toString();
  return { room, link: url.href, qr: pairingQR(url) };
}

export function pairingQR(url) {
  const svg = renderSVG(url.href, { ecc: 'M', border: 4 });
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

export function readPhonePairing() {
  const url = new URL(location.href);
  const room = url.searchParams.get('room');
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  history.replaceState(null, '', `${url.pathname}${url.search}`);
  return { room, token };
}

export function phoneDeviceName() {
  if (harmony) return /Tablet/i.test(navigator.userAgent) ? msg.phone.harmonyTablet : msg.phone.harmony;
  if (appleMobile) return /iPhone|iPod/.test(navigator.userAgent) ? 'iPhone' : 'iPad';
  return /Android/i.test(navigator.userAgent) ? msg.phone.android : msg.camera.phone;
}
