// The document and its styles paint before the project module graph loads.
const { html, css, theme, replay, teleop, demo } = initial;
document.documentElement.dataset.theme = theme;
document.documentElement.lang = initial.lang;
const style = document.createElement('style');
style.textContent = css;
document.head.append(style);
document.body.id = 'playground';
document.body.innerHTML =
  '<section id="example-page" class="scene-introduction"><article class="description-text" data-example-panel></article></section>';
const root = document.body.firstElementChild;
const detail = root.firstElementChild;
const template = document.createElement('template');
template.innerHTML = html;
const content = template.content;
const title = content.querySelector('h1');
title?.remove();
if (!teleop) content.querySelectorAll('a[href^="#teleop"]').forEach((link) => link.remove());
if (!demo) content.querySelectorAll('a[href="#demo"]').forEach((link) => link.remove());
if (replay) {
  detail.className = 'demo-scene-status';
  detail.append(...(content.querySelector('[data-panel]')?.childNodes ?? []));
} else detail.append(content);
window.addEventListener(
  'message',
  ({ ports: [port] }) => {
    const measure = () => Math.ceil(root.getBoundingClientRect().height);
    new ResizeObserver(() => port.postMessage({ height: measure() })).observe(root);
    if (title && !replay) port.postMessage({ title: title.textContent });
    port.onmessage = async ({ data }) => {
      if (data.theme) document.documentElement.dataset.theme = data.theme;
      if (data.fonts)
        for (const { bytes, family, weight, unicodeRange } of data.fonts) {
          const font = new FontFace(family, bytes, { weight, unicodeRange });
          document.fonts.add(font);
        }
      if (data.icons)
        for (const node of detail.querySelectorAll('i[data-icon]')) {
          const svg = data.icons.get(node.dataset.icon);
          if (svg)
            node.style.mask =
              'url("data:image/svg+xml,' + encodeURIComponent(svg) + '") center / contain no-repeat';
        }
      if (data.painted) {
        measure();
        await document.fonts.ready;
        port.postMessage({ painted: true, height: measure() });
      }
    };
  },
  { once: true },
);
