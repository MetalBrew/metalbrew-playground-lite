import { canTeleop } from './device.js';
import { mountIcons } from './icon-park.js';
import DOMPurify from 'dompurify';
import { sceneIntroduction, updateIntroduction } from './scene-controls.js';

export function homePath(config, lang) {
  return config.home.replace('{lang}', lang);
}

export function renderHome(home, entry, source, asset, css) {
  if (typeof source !== 'string') throw Error('Missing workspace home HTML');
  const content = DOMPurify.sanitize(source, {
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS: ['style', 'form', 'iframe', 'foreignObject'],
    FORBID_ATTR: ['name', 'style', 'autofocus', 'popover', 'popovertarget'],
    RETURN_DOM_FRAGMENT: true,
  });
  for (const node of content.querySelectorAll('*')) {
    for (const { name } of [...node.attributes]) {
      if (/^data-(action|scene|nb|wrist-camera-side|example-panel)$/.test(name)) node.removeAttribute(name);
    }
  }
  if (asset !== undefined) {
    for (const node of content.querySelectorAll('img[src],video[src],source[src],audio[src]')) {
      const path = node.getAttribute('src').replace(/^\.\//, '');
      if (!path.startsWith('assets/')) continue;
      if (!asset) {
        node.removeAttribute('src');
        continue;
      }
      try {
        node.src = asset(path.slice(7));
      } catch {
        node.removeAttribute('src');
      }
    }
  }
  home.innerHTML = sceneIntroduction(entry, '');
  if (css) {
    const style = document.createElement('style');
    style.textContent = '@scope (#example-page) {\n' + css + '\n}';
    home.append(style);
  }
  const article = home.querySelector('article');
  article.querySelector('.description-text').append(content);
  updateIntroduction(article);
  if (!canTeleop(entry))
    article.querySelectorAll('a[href="#teleop"],a[href^="#teleop/"]').forEach((link) => link.remove());
  if (!entry.config.demo) article.querySelectorAll('a[href="#demo"]').forEach((link) => link.remove());
  mountIcons(article);
  const fields = [...home.querySelectorAll('output[data-state]')].map((node) => [
    node,
    node.dataset.state.split('.'),
  ]);
  article.dataset.examplePanel = '';
  return {
    update(status) {
      for (const [node, path] of fields) {
        const value = path.reduce(
          (obj, key) => (obj != null && Object.hasOwn(obj, key) ? obj[key] : undefined),
          status,
        );
        const text =
          typeof value === 'number'
            ? String(+value.toFixed(3))
            : typeof value === 'string' || typeof value === 'boolean'
              ? String(value)
              : '—';
        if (node.textContent !== text) node.textContent = text;
      }
    },
  };
}
