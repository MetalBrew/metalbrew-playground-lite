import zh from './zh.js';
import en from './en.js';

const languages = { zh, en };
const storageKey = 'metalbrew-language';

function readLanguage() {
  if (Object.hasOwn(languages, globalThis.exampleLocale)) return globalThis.exampleLocale;
  if (typeof document === 'undefined') return globalThis.name === 'en' ? 'en' : 'zh';
  const requested = new URL(location.href).searchParams.get('lang');
  if (Object.hasOwn(languages, requested)) return requested;
  try {
    return localStorage.getItem(storageKey) === 'en' ? 'en' : 'zh';
  } catch {
    return 'zh';
  }
}

export let locale = readLanguage();
export let msg = languages[locale];
if (typeof document !== 'undefined') document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';

export function sceneMessages(zh, en) {
  return new Proxy(
    {},
    {
      get(_, key) {
        return (locale === 'en' ? en : zh)[key] ?? msg[key];
      },
    },
  );
}

const labelAttributes = new Set([
  'title',
  'aria-label',
  'aria-roledescription',
  'placeholder',
  'alt',
  'data-feature-title',
  'data-feature-tooltip',
]);

function collectLabels(source, target, labels) {
  for (const [key, value] of Object.entries(source)) {
    const translated = target[key];
    if (typeof value === 'string' && typeof translated === 'string' && value && value !== translated) {
      if (!labels.has(value) || labels.get(value) === translated) labels.set(value, translated);
      else labels.set(value, null);
    } else if (value && typeof value === 'object' && translated) collectLabels(value, translated, labels);
  }
}

export function updateLabels(previous, root = document.body) {
  const labels = new Map();
  collectLabels(previous, msg, labels);
  const translate = (value, element) => {
    const key = value.trim();
    let translated = labels.get(key);
    if (translated === null) {
      const group = element.closest('[data-language-group]')?.dataset.languageGroup;
      if (previous[group]) {
        const field = Object.keys(previous[group]).find((name) => previous[group][name] === key);
        if (field) translated = msg[group][field];
      }
    }
    return translated ? value.replace(key, () => translated) : value;
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE)
        return node.parentElement.localName === 'textarea'
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT;
      return node.matches(
        'script, style, svg, pre, code, [contenteditable], [translate="no"], .studio-message, .notebook-markdown, .cell-output, .cm-editor',
      )
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = translate(node.data, node.parentElement);
      if (value !== node.data) node.data = value;
    } else {
      for (const attr of node.attributes) {
        if (labelAttributes.has(attr.name)) {
          const value = translate(attr.value, node);
          if (value !== attr.value) attr.value = value;
        }
      }
    }
  }
  if (root === document.body) document.title = translate(document.title, document.documentElement);
}

export function switchLanguage() {
  const previous = msg;
  locale = locale === 'zh' ? 'en' : 'zh';
  msg = languages[locale];
  const url = new URL(location.href);
  try {
    localStorage.setItem(storageKey, locale);
    url.searchParams.delete('lang');
  } catch {
    url.searchParams.set('lang', locale);
  }
  if (url.href !== location.href) history.replaceState(history.state, '', url);
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  updateLabels(previous);
  window.dispatchEvent(new Event('languagechange'));
}
