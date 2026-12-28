import { motion } from './lite-motion.js';
import DOMPurify from 'dompurify';
import { canTeleop } from './device.js';
import { readIcon } from './icon-park.js';
import { prepareHome } from './scene-controls.js';
import { panelFrame } from '../sandbox/project.js';
import { observeTheme, currentTheme } from './theme.js';
import { locale } from '../locales/index.js';
import workspace from './workspace.css?raw';
import theme from './theme.css?raw';
import controls from './lite-ui.css?inline';
import introduction from './scene-introduction.css?inline';
import guide from './home.css?inline';

export function homePath(config, lang) {
  return config.home.replace('{lang}', lang);
}

const styles = [
  theme,
  controls,
  introduction,
  workspace,
  guide,
  'html:root,body#playground{background:transparent;height:auto;width:100%;overflow:hidden}body#playground{font:var(--weight-body) var(--text-body)/1.72 var(--font-sans)}',
]
  .join('\n')
  .replace(/^@import .*$/gm, '');
const icons = new Map();
async function panelIcons(html) {
  const names = new Set([...html.matchAll(/data-icon=["']([A-Z]\w*)["']/g)].map((match) => match[1]));
  return new Map(
    await Promise.all(
      [...names].map(async (name) => {
        if (!icons.has(name))
          icons.set(
            name,
            readIcon(name + '.svg').catch(() => ''),
          );
        return [name, await icons.get(name)];
      }),
    ),
  );
}

// Load only the matching subsets of Lite's own fonts. Sandboxed documents never
// receive a fetch capability, including for user-supplied CSS or font URLs.
const fonts = new Map();
function panelFonts(text) {
  const codes = new Set([...text].map((c) => c.codePointAt(0)));
  const subsets = [];
  for (const sheet of document.styleSheets) {
    if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
    for (const rule of sheet.cssRules) {
      if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
      const style = rule.style;
      const family = style.fontFamily.replace(/["']/g, '');
      if (!['Lite Han VF', 'JetBrains Mono Variable'].includes(family)) continue;
      const unicodeRange = style.unicodeRange || 'U+0-10FFFF';
      if (
        !unicodeRange.split(',').some((range) => {
          const [first, last] = range
            .trim()
            .slice(2)
            .split('-')
            .map((n) => parseInt(n, 16));
          for (const c of codes) if (c >= first && c <= (last ?? first)) return true;
        })
      )
        continue;
      const file = /url\(["']?([^"')]+)/.exec(style.getPropertyValue('src'))?.[1];
      if (!file) continue;
      const url = new URL(file, sheet.href ?? document.baseURI);
      if (url.origin !== location.origin) continue;
      if (!fonts.has(url.href))
        fonts.set(
          url.href,
          fetch(url).then((r) => r.arrayBuffer()),
        );
      subsets.push(
        fonts.get(url.href).then((bytes) => ({ bytes, family, weight: style.fontWeight, unicodeRange })),
      );
    }
  }
  return Promise.all(subsets);
}

// Both masks travel the same distance, even when the guide extends below the fold.
function revealHome(frame, placeholder, height) {
  const span = Math.min(height, window.innerHeight);
  const edge = Math.min(360, span * 0.6);
  function sweep(node, from, to) {
    const maskImage = `linear-gradient(${from} ${span}px, ${to} ${span + edge}px)`;
    const maskSize = `100% ${2 * span + edge}px`;
    return node.animate(
      [`0 -${span + edge}px`, '0 0'].map((maskPosition) => ({
        maskImage,
        maskSize,
        maskPosition,
        maskRepeat: 'no-repeat',
      })),
      motion.homeReveal,
    );
  }
  sweep(frame, 'black', 'transparent');
  const exit = sweep(placeholder, 'transparent', 'black');
  exit.onfinish = exit.oncancel = () => placeholder.remove();
}

export function renderHome(home, entry, source, files, css, command, replay = false, previous) {
  if (typeof source !== 'string') throw Error('Missing workspace home HTML');
  if (!replay && !previous && !home.querySelector('.home-placeholder')) prepareHome(home, entry);
  const parent = replay ? home : home.querySelector('article');
  if (replay && !previous) parent.replaceChildren();
  const placeholder = previous || replay ? null : parent.querySelector('.description-text');
  const content = DOMPurify.sanitize(source, {
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS: ['style', 'form', 'iframe', 'foreignObject'],
    FORBID_ATTR: ['autofocus', 'popover', 'popovertarget', 'srcset'],
    RETURN_DOM_FRAGMENT: true,
  });
  for (const node of content.querySelectorAll('[src]')) {
    const path = node.getAttribute('src').replace(/^\.\//, '');
    node.removeAttribute('src');
    if (path.startsWith('assets/')) node.dataset.exampleAsset = path.slice(7);
  }
  const template = document.createElement('template');
  template.content.append(content);
  const html = template.innerHTML;
  let channel,
    loading,
    status,
    active = false,
    disposed = false;
  let committed = !previous,
    painted = false,
    title,
    height;
  const ready = Promise.withResolvers();
  const assets = panelIcons(html);
  const faces = panelFonts(template.content.textContent + '0123456789');
  function reveal() {
    if (!committed || disposed || !painted) return;
    const frame = channel.frame;
    if (title && !replay) {
      const heading = home.querySelector('#scene-heading');
      if (heading.textContent !== title) heading.textContent = title;
    }
    if (height && frame.style.height !== height + 'px') frame.style.height = height + 'px';
    if (!frame.classList.contains('pending')) return;
    const oldHeight = parent.offsetHeight;
    // An offscreen candidate can report zero until its first visible layout.
    // Keep the occupied space until ResizeObserver delivers that measurement.
    if (!height && previous && oldHeight) frame.style.height = oldHeight + 'px';
    const dock = home.closest('.example-dock');
    const offset = dock?.scrollTop;
    frame.classList.remove('pending');
    previous?.dispose();
    previous = null;
    home.removeAttribute('aria-busy');
    if (offset) dock.scrollTop = offset;
    if (!motion.reduced() && !replay && height) {
      if (Math.abs(height - oldHeight) > 1)
        parent.animate([{ height: oldHeight + 'px' }, { height: height + 'px' }], motion.panel);
      if (placeholder?.isConnected && oldHeight) {
        revealHome(frame, placeholder, Math.max(oldHeight, height));
        return;
      }
    }
    placeholder?.remove();
  }
  function notify(data) {
    if (Number.isFinite(data.height) && data.height > 0) height = Math.min(50000, data.height);
    if (data.painted) painted = true;
    if (typeof data.title === 'string') title = data.title;
    if (painted && (data.painted || data.height || data.title)) {
      ready.resolve();
      reveal();
    }
    if (!committed || replay || disposed) return;
    if (data.command && typeof data.command.type === 'string') command?.(data.command);
    if (data.navigate)
      home.dispatchEvent(new CustomEvent('example-navigate', { detail: data.navigate, bubbles: true }));
  }
  function activate(input, handler) {
    files = input;
    command = handler;
    const current = channel;
    if (!current) return;
    loading = current.activate(files);
    loading
      .then(() => {
        if (current !== channel || disposed) return;
        active = true;
        if (status) current.send('status', status);
      })
      .catch((error) => {
        if (!disposed && current === channel) console.error(error);
      });
  }
  function mount() {
    if (disposed || !parent.isConnected) return;
    active = false;
    channel?.dispose();
    const initial = {
      html,
      css: styles + '\n' + (css ?? ''),
      theme: currentTheme(),
      lang: locale,
      teleop: canTeleop(entry),
      demo: !!entry.config?.demo,
      replay,
    };
    painted = false;
    const current = (channel = panelFrame(null, initial, parent, notify));
    const frame = current.frame;
    frame.title = entry.title;
    frame.className = 'example-home pending';
    void assets.then((icons) => current.decorate({ icons }));
    void faces.then((fonts) => current.decorate({ fonts })).catch(console.warn);
    const timeout = setTimeout(() => current.decorate({ painted: true }), 160);
    void Promise.allSettled([assets, faces]).then(() => {
      clearTimeout(timeout);
      current.decorate({ painted: true });
    });
    if (files) activate(files, command);
    current.ready.then(() => {
      if (!disposed && current === channel) frame.addEventListener('load', mount, { once: true });
    });
  }
  const unsubscribe = observeTheme((theme) => channel?.decorate({ theme }));
  if (parent.isConnected) mount();
  else queueMicrotask(mount);
  return {
    ready: ready.promise,
    async prepare(value) {
      await loading;
      if (!disposed) await channel.call('status', { value, reset: true });
    },
    activate,
    commit() {
      committed = true;
      reveal();
    },
    update(value, reset) {
      status = { value, reset };
      if (active) channel.send('status', status);
    },
    dispose() {
      disposed = true;
      ready.resolve();
      if (committed) previous?.dispose();
      placeholder?.remove();
      unsubscribe();
      channel?.dispose();
    },
  };
}
