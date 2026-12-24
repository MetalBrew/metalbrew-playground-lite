import { requestMessages } from './messages.mjs';
const encoder = new TextEncoder();
export const cookieName = '__Host-mbpg-access';
export const sessionSeconds = 86400;

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function decode(value) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (character) =>
    character.charCodeAt(0),
  );
}

async function key(env) {
  if (!env?.PLAYGROUND_PASSWORD) throw new Error('未配置 PLAYGROUND_PASSWORD');
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`mbpg-v1\0${env.PLAYGROUND_PASSWORD}\0${env.PLAYGROUND_SESSION_SECRET || ''}`),
  );
  return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sign(value, env) {
  const payload = encode(encoder.encode(JSON.stringify(value)));
  const signature = await crypto.subtle.sign('HMAC', await key(env), encoder.encode(payload));
  return `${payload}.${encode(new Uint8Array(signature))}`;
}

export async function verify(token, env, purpose, host) {
  if (!token || token.length > 2048) return null;
  const signingKey = await key(env);
  try {
    const parts = token.split('.');
    if (
      parts.length !== 2 ||
      !(await crypto.subtle.verify('HMAC', signingKey, decode(parts[1]), encoder.encode(parts[0])))
    )
      return null;
    const value = JSON.parse(new TextDecoder().decode(decode(parts[0])));
    return value.purpose === purpose &&
      value.host === host &&
      Number.isFinite(value.exp) &&
      value.exp > Date.now()
      ? value
      : null;
  } catch {
    return null;
  }
}

export function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

export async function authorized(request, env, host = new URL(request.url).host) {
  if (!env?.PLAYGROUND_PASSWORD) return true;
  const token = request.headers
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  return Boolean(await verify(token, env, 'access', host));
}

export function sameOrigin(request, expectedOrigin = new URL(request.url).origin) {
  const origin = request.headers.get('origin');
  return (!origin || origin === expectedOrigin) && request.headers.get('sec-fetch-site') !== 'cross-site';
}

export async function login(request, env) {
  const errors = requestMessages(request);
  if (!sameOrigin(request)) return json({ error: errors.sameOrigin }, 403);
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
    return json({ error: errors.format }, 415);
  const text = await request.text();
  if (text.length > 4096) return json({ error: errors.tooLong }, 413);
  const supplied = new URLSearchParams(text).get('password') || '';
  const digest = async (value) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  const expected = await digest(env.PLAYGROUND_PASSWORD),
    actual = await digest(supplied);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected[i] ^ actual[i];
  if (difference) return json({ error: errors.password }, 401);
  const token = await sign(
    { purpose: 'access', host: new URL(request.url).host, exp: Date.now() + sessionSeconds * 1000 },
    env,
  );
  return json({ ok: true }, 200, {
    'Set-Cookie': `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${sessionSeconds}`,
  });
}

const accessLabels = {
  zh: {
    title: '访问许可 · MetalBrew Playground',
    heading: '预览访问许可',
    description: '输入共享访问密码，继续体验 Playground。',
    password: '访问密码',
    enter: '进入 Playground',
    failed: '暂时无法登录',
    switch: 'English',
  },
  en: {
    title: 'Access · MetalBrew Playground',
    heading: 'Preview access',
    description: 'Enter the shared access password to continue to Playground.',
    password: 'Access password',
    enter: 'Enter Playground',
    failed: 'Unable to sign in. Try again later.',
    switch: '中文',
  },
};

export const loginPage = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>MetalBrew Playground</title><link rel="icon" href="data:,"><style>
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:#141818;color:#f3f6f5;font-family:system-ui,"Microsoft YaHei",sans-serif}main{width:min(100%,380px);padding:32px;border:1px solid #ffffff24;border-radius:24px;background:#ffffff08;box-shadow:0 20px 80px #0004}small{color:#73d8c0;letter-spacing:.08em}h1{font-size:24px;font-weight:550;margin:14px 0}p{color:#b2bebb;font-size:14px;line-height:1.8}label{display:block;font-size:14px;margin:24px 0 10px}input,button{width:100%;font:inherit;border-radius:12px;padding:13px 16px}input{border:1px solid #ffffff30;background:#0003;color:inherit;outline-color:#73d8c0}button{margin-top:16px;background:#73d8c0;border:0;color:#102a24;cursor:pointer}button:disabled{opacity:.6}#message{min-height:24px;margin-bottom:0;color:#eda59e}

#language{width:auto;float:right;margin:0;padding:2px 5px;background:transparent;color:#73d8c0;font-size:14px}
</style><main><button type="button" id="language"></button><small>METALBREW PLAYGROUND</small><h1></h1><p></p><form action="/__access" method="post"><label for="password"></label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus><button></button><p id="message" role="status" aria-live="polite"></p></form></main><script>
const labels = ${JSON.stringify(accessLabels)};
const language = document.querySelector('#language'), button = document.querySelector('form button'), message = document.querySelector('#message');
const url = new URL(location.href);
let locale = url.searchParams.get('lang');
if (!Object.hasOwn(labels, locale)) {
  locale = 'zh';
  try { if (localStorage.getItem('metalbrew-language') === 'en') locale = 'en'; } catch {}
}
function render() {
  const text = labels[locale];
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = text.title;
  document.querySelector('h1').textContent = text.heading;
  document.querySelector('main > p').textContent = text.description;
  document.querySelector('label').textContent = text.password;
  button.textContent = text.enter;
  language.textContent = text.switch;
  message.textContent = '';
}
language.addEventListener('click', () => {
  locale = locale === 'zh' ? 'en' : 'zh';
  try { localStorage.setItem('metalbrew-language', locale); } catch {}
  url.searchParams.set('lang', locale);
  history.replaceState(null, '', url);
  render();
});
render();
document.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = language.disabled = true;
  message.textContent = '';
  try {
    const response = await fetch('/__access', { method: 'POST', headers: { 'X-Playground-Language': locale }, body: new URLSearchParams(new FormData(event.target)) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || labels[locale].failed);
    if (location.pathname === '/__access') location.replace('/?lang=' + locale);
    else location.reload();
  } catch (error) {
    message.textContent = error.message;
    button.disabled = language.disabled = false;
  }
});
</script></html>`;
