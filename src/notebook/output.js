import '@fontsource-variable/noto-sans-sc';
import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import markedKatex from 'marked-katex-extension';
import 'katex/dist/katex.min.css';
import { renderOutputImage } from './image-preview.js';

const marked = new Marked(markedKatex({ throwOnError: false }));
const sanitize = (html) =>
  DOMPurify.sanitize(html, { ALLOW_DATA_ATTR: false, FORBID_TAGS: ['style', 'form', 'iframe'] });
export const renderMarkdown = (source) => sanitize(marked.parse(source));
export const renderAgentMarkdown = (source) =>
  DOMPurify.sanitize(marked.parse(source), {
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['style', 'form', 'iframe', 'img', 'video', 'audio', 'source', 'image', 'input', 'button'],
    FORBID_ATTR: ['style', 'src', 'srcset', 'poster'],
  });
export const widgetViewMime = 'application/vnd.jupyter.widget-view+json';
const richMimes = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/svg+xml',
  'text/markdown',
  'text/html',
  'application/json',
  'text/plain',
];
const ansi = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const asText = (value) => (Array.isArray(value) ? value.join('') : String(value ?? ''));

export function renderBundle(data) {
  const wrapper = document.createElement('div');
  wrapper.className = 'notebook-rich-output';
  const mime = richMimes.find((type) => Object.hasOwn(data, type));
  if (mime?.startsWith('image/')) {
    const image =
      mime === 'image/svg+xml'
        ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(asText(data[mime]))
        : `data:${mime};base64,${asText(data[mime])}`;
    wrapper.append(renderOutputImage(image));
  } else if (mime === 'text/markdown' || mime === 'text/html') {
    wrapper.classList.add('notebook-markdown');
    wrapper.innerHTML =
      mime === 'text/markdown' ? renderMarkdown(asText(data[mime])) : sanitize(asText(data[mime]));
  } else {
    const text = document.createElement('pre');
    text.textContent = (
      mime === 'application/json' ? JSON.stringify(data[mime], null, 2) : asText(data['text/plain'])
    ).replace(ansi, '');
    wrapper.append(text);
  }
  return wrapper;
}

export function renderTextOutput(output) {
  const block = document.createElement('pre');
  block.textContent = asText(
    output.output_type === 'error' ? output.traceback.join('\n') || output.evalue : output.text,
  ).replace(ansi, '');
  block.classList.toggle('has-error', output.output_type === 'error' || output.name === 'stderr');
  return block;
}

export function notebookOutput({ kind, content }) {
  if (kind === 'stream') return { output_type: kind, name: content.name, text: content.text };
  if (kind === 'error')
    return { output_type: kind, ename: content.ename, evalue: content.evalue, traceback: content.traceback };
  if (['display_data', 'update_display_data', 'execute_result'].includes(kind)) {
    const output = {
      output_type: kind === 'execute_result' ? kind : 'display_data',
      data: content.data,
      metadata: content.metadata,
    };
    if (kind === 'execute_result') output.execution_count = content.execution_count;
    return output;
  }
}
