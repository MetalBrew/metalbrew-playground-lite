import zh from './locales/zh.js';
import en from './locales/en.js';

const languages = { zh, en };
const storageKey = 'metalbrew-language';

function readLanguage() {
  if (typeof document === 'undefined') return globalThis.name === 'en' ? 'en' : 'zh';
  const requested = new URL(location.href).searchParams.get('lang');
  if (Object.hasOwn(languages, requested)) return requested;
  try { return localStorage.getItem(storageKey) === 'en' ? 'en' : 'zh'; }
  catch { return 'zh'; }
}

export const locale = readLanguage();
export const msg = languages[locale];
if (typeof document !== 'undefined') document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';

export function switchLanguage() {
  const url = new URL(location.href);
  if ((document.querySelector('#playground, #phone-app') || url.searchParams.has('scene')) && !window.confirm(msg.language.reload)) return;
  const next = locale === 'zh' ? 'en' : 'zh';
  try {
    localStorage.setItem(storageKey, next);
    url.searchParams.delete('lang');
  } catch {
    url.searchParams.set('lang', next);
  }
  if (url.href === location.href) location.reload();
  else location.replace(url.href);
}
