import { mountPanel } from './panel.js';
import Code from '@icon-park/svg/es/icons/Code';
import Preview from '@icon-park/svg/es/icons/PreviewOpen';
import { element, button } from '../ui/controls.js';
import { renderGlyph } from '../ui/lite-icons.js';
import { locale } from '../locales/index.js';
import { createPythonEditor } from '../python/editor.js';

const types = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  mkv: 'video/x-matroska',
};
const mime = (path) => types[path.split('.').pop().toLowerCase()];

export function previewFile(node, path, context, fallback) {
  const { project } = context;
  const html = /\.html?$/i.test(path);
  const source = project.files.get(path);
  const urls = new Map();
  function url(name) {
    const data = project.files.get(name);
    if (data == null || !mime(name)) return;
    if (!urls.has(name)) urls.set(name, URL.createObjectURL(new Blob([data], { type: mime(name) })));
    return urls.get(name);
  }
  const release = () => urls.forEach((link) => URL.revokeObjectURL(link));
  if (mime(path)) {
    const video = mime(path).startsWith('video/');
    const media = element(video ? 'video' : 'img', '');
    if (video) {
      media.controls = media.playsInline = true;
      media.preload = 'metadata';
    } else media.alt = path;
    media.onerror = () => node.replaceChildren(fallback());
    media.src = url(path);
    node.classList.add('cr-media');
    node.append(media);
    return {
      hide() {
        if (video) media.pause();
      },
      destroy() {
        this.hide();
        release();
      },
    };
  }
  if ((!html && !/\.(md|markdown)$/i.test(path)) || typeof source !== 'string') return;
  const content = element('section', '');
  const toggle = button('', Code, () => render(!raw));
  node.classList.add('cr-markdown');
  node.append(toggle, content);
  let editor,
    raw,
    disposed = false,
    version = 0;
  function change(value) {
    project.write(path, value, 'editor');
  }
  function resolveImage(src) {
    if (!src || src.includes(':')) return;
    const name = new URL(src, 'https://lite/' + path).pathname.slice(1);
    if (mime(name)?.startsWith('image/')) {
      try {
        return url(decodeURIComponent(name));
      } catch {
        return;
      }
    }
  }
  async function render(code) {
    const request = ++version;
    raw = code;
    editor?.destroy();
    content.replaceChildren();
    const title = code ? (locale === 'zh' ? '渲染' : 'Render') : locale === 'zh' ? '源码' : 'Source';
    toggle.title = title;
    toggle.setAttribute('aria-label', title);
    toggle.innerHTML = renderGlyph(code ? Preview : Code, 16);
    toggle.append(title);
    if (code) {
      editor = createPythonEditor({
        parent: content,
        source: project.files.get(path),
        label: path,
        language: 'Text',
        change,
      });
    } else if (html) {
      editor = mountPanel(content, context, path);
    } else {
      try {
        const { richText } = await import('./rich-text.js');
        if (!disposed && version === request)
          editor = richText(content, project.files.get(path), change, { label: path, resolveImage });
      } catch (error) {
        if (!disposed && version === request) content.textContent = error.message;
      }
    }
  }
  render(false);
  return {
    destroy() {
      disposed = true;
      editor?.destroy();
      release();
    },
    sync() {
      editor?.sync?.();
    },
    selection() {
      if (!editor || (html && !raw)) return;
      if (raw) {
        const { from, to } = editor.state.selection.main;
        return editor.state.sliceDoc(from, to);
      }
      const { from, to } = editor.state.selection;
      return editor.state.doc.textBetween(from, to);
    },
  };
}
