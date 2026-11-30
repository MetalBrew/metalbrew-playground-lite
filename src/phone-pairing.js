import qrcode from 'qrcode-generator';

export async function createPhonePairing(signal, mode) {
  const base = new URL('api/phone/', new URL(import.meta.env.BASE_URL, location.origin));
  const configResponse = await fetch(new URL('config', base), { signal });
  if (!configResponse.ok || !configResponse.headers.get('content-type')?.includes('application/json')) throw new Error('手机配对服务不可用，请稍后重试');
  const { origin } = await configResponse.json();
  const response = await fetch(new URL('rooms', base), { method: 'POST', signal });
  const room = await response.json();
  if (!response.ok) throw new Error(room.error || '无法创建配对');
  const url = new URL(`${import.meta.env.BASE_URL}phone/`, origin);
  url.searchParams.set('room', room.id);
  if (mode) url.searchParams.set('mode', mode);
  url.hash = new URLSearchParams({ token: room.phoneToken }).toString();
  const code = qrcode(0, 'M');
  code.addData(url.href);
  code.make();
  return { room, link: url.href, qr: code.createDataURL(5, 20) };
}

export function readPhonePairing() {
  const url = new URL(location.href);
  const room = url.searchParams.get('room');
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  history.replaceState(null, '', `${url.pathname}${url.search}`);
  return { room, token };
}

export function phoneDeviceName() {
  return /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android 手机' : '手机';
}
