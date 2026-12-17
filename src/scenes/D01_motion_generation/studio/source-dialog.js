import Close from '@icon-park/svg/es/icons/Close';
import Code from '@icon-park/svg/es/icons/FileCode';
import Down from '@icon-park/svg/es/icons/Down';
import Copy from '@icon-park/svg/es/icons/Copy';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { msg } from '../../../locales/index.js';
import { button, escape } from '../../../authoring/panels.js';
import { createPythonEditor } from '../../../python/editor.js';
import { motion } from '../../../ui/lite-motion.js';
import { glyph } from '../../../ui/lite-icons.js';
import { copyText } from '../../../ui/scene-controls.js';
import { speechScript, speechTiming } from './speech-data.js';

function sourceFiles(action, source) {
  const labels = msg.studio.files;
  if (!action) return [['edit_motion.py', labels.script, source]];
  const { scripts = [], speech, effects } = action.metadata;
  const files = scripts.map((code, i) => [`edit_motion${scripts.length > 1 ? '-' + (i + 1) : ''}.py`, labels.script, code]);
  files.push(['motion.json', labels.motion, source]);
  if (action.music) {
    const { meta, score, timeline, levels } = action.music;
    files.push(['song.music.js', labels.song, meta.source], ['score.json', labels.score, score],
      ['music.json', labels.notes, { ...timeline, intensity: meta.intensity, levels }]);
  }
  if (speech) {
    const lines = speechScript(speech);
    files.push(['synthesize_speech.json', labels.voice, { lines }], ['speech.json', labels.timing, speechTiming(speech)]);
  }
  if (effects) files.push(['effects.json', labels.effects, effects]);
  files.push(['validation.json', labels.report, action.report]);
  return files;
}

export function openSourceDialog({ action, source, label, change, regenerate, onClose }) {
  const dialog = document.createElement('dialog');
  const editors = [];
  dialog.className = 'studio-source-dialog';
  dialog.setAttribute('aria-label', label);
  dialog.innerHTML = `<header>${glyph(Code, 21)}<strong>${escape(label)}</strong>
    ${button('close-source', msg.studio.closeSource, Close, 'studio-icon')}</header>
    <div class="studio-files"></div><pre role="status"></pre>`;
  const status = dialog.querySelector('pre');
  function progress(text) {
    status.classList.remove('studio-error');
    status.textContent = text;
  }
  function close() {
    if (!dialog.isConnected) return;
    dialog.close();
    for (const editor of editors) editor.destroy();
    dialog.remove();
    onClose();
  }
  for (const [name, title, value] of sourceFiles(action, source)) {
    const row = document.createElement('details');
    const editable = name === 'motion.json' && !!regenerate;
    const language = name.endsWith('.py') ? 'Python' : name.endsWith('.js') ? 'JavaScript' : 'JSON';
    row.innerHTML = `<summary><span>${escape(title)}</span><code>${name}</code><small data-lang="${language}">${language}</small>${glyph(Down, 16)}</summary>
      <div class="cell-editor"></div><footer>${button('copy-source', msg.notebook.copy, Copy)}
      ${editable ? button('regenerate', msg.studio.regenerate, null, 'primary') : ''}</footer>`;
    dialog.querySelector('.studio-files').append(row);
    const container = row.querySelector('.cell-editor');
    let editor;
    row.ontoggle = () => {
      if (!row.open || !dialog.isConnected) return;
      if (editor) return editor.requestMeasure();
      editor = createPythonEditor({
        parent: container, source: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
        readonly: !editable, label: name, change: editable ? change : undefined, language,
        extensions: language === 'JSON' ? [json()] : language === 'JavaScript' ? [javascript()] : [],
      });
      editors.push(editor);
    };
    const copy = row.querySelector('[data-studio=copy-source]');
    copy.onclick = async () => {
      const text = editor.state.doc.toString();
      try {
        await copyText(text);
      } catch {
        // Clipboard API is unavailable on plain HTTP LAN previews.
        editor.dispatch({ selection: { anchor: 0, head: text.length } });
        editor.focus();
        if (!document.execCommand('copy')) return progress(msg.notebook.copyFailed);
      }
      const caption = copy.lastElementChild;
      caption.textContent = msg.notebook.copied;
      setTimeout(() => { caption.textContent = msg.notebook.copy; }, 1600);
    };
    const save = row.querySelector('[data-studio=regenerate]');
    if (save) save.onclick = async () => {
      save.disabled = container.inert = true;
      progress(msg.studio.compiling);
      try {
        await regenerate(editor.state.doc.toString());
        close();
      } catch (error) {
        status.classList.add('studio-error');
        status.textContent = error.message;
        save.disabled = container.inert = false;
      }
    };
  }
  dialog.onclose = close;
  dialog.querySelector('[data-studio=close-source]').onclick = close;
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  };
  document.body.append(dialog);
  dialog.showModal();
  if (!motion.reduced()) dialog.animate([{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0' }], motion.panel);
  return { close, progress };
}
