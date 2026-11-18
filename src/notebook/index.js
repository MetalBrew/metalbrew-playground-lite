import './style.css';
import '@fontsource-variable/jetbrains-mono';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, Decoration, lineNumbers, highlightActiveLineGutter, keymap, drawSelection, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput } from '@codemirror/language';
import { python } from '@codemirror/lang-python';
import { closeBrackets, closeBracketsKeymap, autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import { Marked } from 'marked';
import markedKatex from 'marked-katex-extension';
import 'katex/dist/katex.min.css';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Download from '@icon-park/svg/es/icons/Download';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Copy from '@icon-park/svg/es/icons/Copy';
import Square from '@icon-park/svg/es/icons/Square';
import Up from '@icon-park/svg/es/icons/Up';
import Down from '@icon-park/svg/es/icons/Down';
import { manifest } from '../runtime.js';
import { sceneIntroduction, resetSceneButton, copyText } from '../ui.js';
import { featureTags } from '../scene-features.js';
import { createNotebookFollow } from './follow.js';
import { currentTheme, observeTheme } from '../theme.js';
import { createWidgets, renderBundle } from './widgets.js';
import { sceneCategory, sceneEntry, catalog } from '../scenes/index.js';
export { createNotebookRuntime } from './runtime.js';

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const marked = new Marked(markedKatex({ throwOnError: false }));
const sourceText = (source) => Array.isArray(source) ? source.join('') : source;
const glyph = (symbol, size = 17) => symbol({ theme: 'outline', size, fill: 'currentColor', strokeWidth: 3 }).replace(/<\?xml[^>]*>/g, '');
const button = (action, text, symbol, cls = '') => `<button type="button" class="${cls}" data-nb="${action}" aria-label="${text}" title="${text}">${glyph(symbol, action === 'run-cell' ? 19 : 17)}<span>${text}</span></button>`;
const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--code-keyword)' }, { tag: [tags.name, tags.variableName], color: 'var(--code-ink)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-function)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--code-string)' }, { tag: [tags.number, tags.bool], color: 'var(--code-number)' },
  { tag: tags.comment, color: 'var(--code-comment)', fontFamily: '"Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif', fontStyle: 'normal' }, { tag: tags.operator, color: 'var(--code-operator)' },
  { tag: tags.className, color: 'var(--code-class)' }, { tag: tags.punctuation, color: 'var(--code-punctuation)' },
]);
const editorAppearance = {
  '&': { backgroundColor: 'transparent', color: 'var(--code-ink)', fontSize: '13px' },
  '.cm-content': { fontFamily: '"JetBrains Mono Variable", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", monospace', lineHeight: '1.75', padding: '8px 0 14px', caretColor: 'var(--accent-ink)' },
  '.cm-scroller': { fontFamily: 'inherit', overflowX: 'hidden' },
  '.cm-gutters': { backgroundColor: 'var(--code-gutter)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', color: 'var(--code-line)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 9px 0 8px', minWidth: '28px' },
  '.cm-activeLine,.cm-activeLineGutter': { backgroundColor: 'var(--code-active)' },
  '.cm-cursor': { borderLeftColor: 'var(--accent-ink)' },
  '&.cm-focused .cm-selectionBackground,.cm-selectionBackground': { backgroundColor: 'var(--code-selection)' },
  '.cm-tooltip': { backgroundColor: 'var(--code-tooltip)', borderColor: 'var(--border)', borderRadius: '8px' },
};
const editorThemes = { dark: EditorView.theme(editorAppearance, { dark: true }), light: EditorView.theme(editorAppearance, { dark: false }) };

const wrappedIndent = EditorView.decorations.compute(['doc'], (state) => {
  const lines = [];
  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i);
    let columns = 0;
    for (const char of line.text) {
      if (char === ' ') columns++;
      else if (char === '\t') columns += 4 - columns % 4;
      else break;
    }
    if (columns) lines.push(Decoration.line({ attributes: { style: `padding-left:calc(6px + ${columns}ch);text-indent:-${columns}ch` } }).range(line.from));
  }
  return Decoration.set(lines);
});

export function createNotebook({ page, stage, generation, resource, progress, onError, runtime }) {
  const original = structuredClone(page.notebook);
  const forceConfig = original.metadata.metalbrew.force || { default: 1, min: .25, max: 4 };
  const inputsReady = stage ? import('./inputs.js') : Promise.resolve(null);
  let inputsModule, widgetUI;
  let forceStrength = forceConfig.default;
  let notebook = structuredClone(original), loaded = false, disposed = false, busy = false, stopTimer, resetPending = false;
  let initialFrame, latestFrame, visual, elements, forceInput = null, targetMatrix, inputEnabled = { ...original.metadata.metalbrew.inputs }, executionCount = 0, follow;
  const editors = new Map(), cellStates = new Map();
  const theme = new Compartment();
  const unobserveTheme = observeTheme((value) => {
    for (const editor of editors.values()) editor.dispatch({ effects: theme.reconfigure(editorThemes[value]) });
  });
  const foldObserver = new ResizeObserver((entries) => { for (const { target } of entries) updateFold(target.closest('[data-cell]').dataset.cell); });
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  function resolveReady() {
    if (loaded && (latestMeta.mode === 'python' || latestFrame)) readyResolve({ frame: latestFrame || initialFrame, meta: latestMeta });
  }
  const send = (type, data = {}) => runtime.send(type, data);
  function updateFold(id) {
    const c = notebook.cells.find((item) => item.id === id);
    const row = elements?.detail.querySelector(`[data-cell="${id}"]`);
    const editor = editors.get(id);
    if (!row || !editor) return;
    const available = editor.contentHeight > 5 * editor.defaultLineHeight + 23;
    const collapsed = available && !!c.metadata?.metalbrew?.collapsed;
    const source = row.querySelector('.cell-source');
    source.style.height = `${collapsed ? 5 * editor.defaultLineHeight + 22 : editor.dom.offsetHeight}px`;
    row.classList.toggle('is-collapsed', collapsed);
    row.classList.toggle('is-foldable', available);
    for (const toggle of row.querySelectorAll('[data-nb="toggle-cell"]')) {
      const visible = available && (toggle.classList.contains('cell-expand') ? collapsed : !collapsed);
      toggle.inert = !visible;
      toggle.setAttribute('aria-hidden', String(!visible));
      toggle.setAttribute('aria-expanded', String(!collapsed));
    }
    row.querySelector('.cell-editor').inert = collapsed;
    editor.requestMeasure();
  }
  function setBusy(value) {
    busy = value;
    if (!elements) return;
    elements.detail.classList.toggle('is-running', value);
    const running = elements.detail.querySelector('.notebook-running');
    running.setAttribute('aria-hidden', String(!value)); running.inert = !value;
    elements.detail.querySelectorAll('[data-nb="run-all"],[data-nb="download"],[data-nb="reset"]').forEach((el) => { el.inert = value; el.setAttribute('aria-hidden', String(value)); });
    elements.detail.querySelectorAll('[data-nb="run-cell"]').forEach((el) => { el.disabled = value; });
    elements.detail.querySelector('[data-nb="reset"]').disabled = value;
    setStatus(value ? '正在运行 Python' : '');
  }
  function setCellState(id, state) {
    const row = elements?.detail.querySelector(`[data-cell="${id}"]`);
    if (!row) return;
    const previous = cellStates.get(id);
    clearTimeout(previous?.timer);
    const status = { state, started: state === 'running' ? performance.now() : previous?.started };
    cellStates.set(id, status);
    const control = row.querySelector('[data-nb="run-cell"],[data-nb="stop"]');
    const running = state === 'running';
    control.dataset.nb = running ? 'stop' : 'run-cell';
    control.innerHTML = `${glyph(running ? Square : Play, running ? 14 : 19)}<span>${running ? '停止运行' : '运行单元格'}</span>`;
    control.setAttribute('aria-label', running ? '停止运行此单元格' : '运行单元格');
    control.title = running ? '停止运行此单元格' : '运行单元格';
    control.disabled = !running && busy;
    const display = () => {
      row.dataset.state = state;
      row.querySelector('.cell-state').textContent = ({ running: '运行中', done: '已完成', stopped: '已停止', error: '错误' })[state];
    };
    const remaining = previous?.state === 'running' ? 450 - (performance.now() - previous.started) : 0;
    if (!running && remaining > 0) status.timer = setTimeout(display, remaining);
    else display();
  }
  function finishCells(state) {
    for (const [id, status] of cellStates) if (status.state === 'running') setCellState(id, state);
  }
  function setStatus(text) {
    if (!elements) return;
    elements.detail.querySelector('.notebook-status').textContent = text;
    if (busy && text) elements.detail.querySelector('.notebook-running-label').textContent = text;
  }
  function startRuntime() {
    loaded = false;
    runtime.connect(generation, { message(data) {
      if (disposed || data.id !== generation) return;
      if (data.type === 'download') resource(data);
      else if (data.type === 'progress') progress(data.step, data.status);
      else if (data.type === 'snapshot') {
        initialFrame ??= data;
        latestFrame = data;
        resolveReady();
        if (visual) { visual.update(data); forceInput?.update(); stage?.update(); }
        elements?.ui.observeSimulation(data.status);
      } else if (data.type === 'loaded') {
        loaded = true; latestMeta = data.meta;
        if (elements) { send('activate'); setBusy(false); if (resetPending) { resetPending = false; send('reset'); } else runAutorun(); }
        resolveReady();
      } else if (data.type === 'cell') {
        const c = notebook.cells.find((c) => c.id === data.cell);
        if (c && data.state === 'running') c.execution_count = ++executionCount;
        const row = elements?.detail.querySelector(`[data-cell="${data.cell}"]`);
        if (data.state === 'running') { setBusy(true); follow?.visit(row); }
        if (row) setCellState(data.cell, data.state);
      } else if (data.type === 'camera') {
        stage.captureCamera(data.camera).then((frame) => send('camera-result', { request: data.request, frame }), (error) => send('camera-result', { request: data.request, error: error.message }));
      } else if (data.type === 'display') {
        if (data.bundle.data) appendDisplay(data); else widgetUI?.update(data.bundle, data.cell);
      } else if (data.type === 'scene-reset') {
        clearTimeout(stopTimer); targetMatrix = null; updateInputs(); setStatus('场景已重置');
      } else if (data.type === 'reset') { runAutorun();
      } else if (data.type === 'output' || data.type === 'result') appendOutput(data);
      else if (data.type === 'finished') {
        if (data.stopped) follow?.cancel(); else follow?.finish();
        clearTimeout(stopTimer); setBusy(false); finishCells(data.stopped ? 'stopped' : data.success ? 'done' : 'error');
        setStatus(data.stopped ? '已停止 · 可修改代码后再次运行' : data.success ? '运行完成' : '运行出错 · 请查看单元格输出');
        forceInput?.cancel();
      } else if (data.type === 'error') {
        follow?.finish();
        clearTimeout(stopTimer); setBusy(false); finishCells('error');
        if (!loaded) { readyReject(new Error(data.message)); if (elements) setStatus('启动失败 · 点击从头运行重试'); }
        else { setStatus('运行时错误'); onError(data.message); }
      }
    }, error(event) { follow?.finish(); const error = new Error(event.message || 'Python 运行时启动失败'); if (!loaded) readyReject(error); setBusy(false); finishCells('error'); onError(error.message); } }, page.pythonModules || {});
  }
  function clearOutputs() {
    for (const status of cellStates.values()) clearTimeout(status.timer);
    cellStates.clear();
    executionCount = 0;
    for (const c of notebook.cells) if (c.cell_type === 'code') { c.outputs = []; c.execution_count = null; }
    elements?.detail.querySelectorAll('.cell-output').forEach((el) => { el.replaceChildren(); el.hidden = true; el.classList.remove('has-error'); });
    elements?.detail.querySelectorAll('[data-cell]').forEach((el) => { delete el.dataset.state; el.querySelector('.cell-state').textContent = ''; });
  }
  function appendOutput(data) {
    if (!data.cell) return;
    const c = notebook.cells.find((c) => c.id === data.cell); if (!c) return;
    const name = data.name || 'stdout', last = c.outputs.at(-1);
    const text = data.text + (data.type === 'result' ? '\n' : '');
    if (last?.output_type === 'stream' && last.name === name) last.text = (last.text + text).slice(-24000);
    else c.outputs.push({ output_type: 'stream', name, text: text.slice(-24000) });
    while (c.outputs.length > 100) c.outputs.shift();
    const output = elements?.detail.querySelector(`[data-cell="${data.cell}"] .cell-output`);
    if (output) {
      output.hidden = false;
      let block = output.lastElementChild;
      if (block?.dataset.stream !== name) { block = document.createElement('pre'); block.dataset.stream = name; output.append(block); }
      block.textContent = (block.textContent + text).slice(-24000);
      if (name === 'stderr') block.classList.add('has-error');
      while (output.childElementCount > 100) output.firstElementChild.remove();
      output.scrollTop = output.scrollHeight;
    }
  }
  function appendDisplay({ cell, bundle }) {
    const c = notebook.cells.find((c) => c.id === cell); if (!c) return;
    const output = elements?.detail.querySelector(`[data-cell="${cell}"] .cell-output`); if (!output) return;
    const id = bundle.display_id;
    const previous = id && [...output.querySelectorAll('[data-display]')].find((el) => el.dataset.display === id);
    const block = renderBundle(bundle.data); if (id) block.dataset.display = id;
    const saved = id && c.outputs.find((item) => item.transient?.display_id === id);
    if (saved) saved.data = bundle.data;
    else c.outputs.push({ output_type: 'display_data', data: bundle.data, metadata: {}, ...(id ? { transient: { display_id: id } } : {}) });
    while (c.outputs.length > 40) c.outputs.shift();
    if (previous) previous.replaceWith(block); else output.append(block);
    while (output.childElementCount > 40) output.firstElementChild.remove();
    output.hidden = false;
  }
  function runAutorun() {
    const ids = notebook.metadata.metalbrew.autorun || [];
    if (ids.length) run(notebook.cells.filter((c) => ids.includes(c.id)), false);
  }
  function stop() {
    follow?.cancel();
    if (!busy) return;
    runtime.stop();
    setStatus('正在停止…');
    forceInput?.cancel();
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => {
      setBusy(false); finishCells('stopped'); loaded = false; runtime.restart();
      setStatus('正在重新启动 Python · 已保留代码');
    }, 800);
  }
  function run(cells, restart) {
    if (!loaded) { setStatus('正在准备 Python 运行时…'); return; }
    if (busy) return;
    follow?.cancel();
    if (restart) clearOutputs();
    else for (const c of cells) {
      c.outputs = [];
      const output = elements.detail.querySelector(`[data-cell="${c.id}"] .cell-output`);
      output.textContent = ''; output.hidden = true; output.classList.remove('has-error');
    }
    setBusy(true);
    if (restart) follow?.start();
    send('run', { cells: cells.map((c) => ({ id: c.id, source: sourceText(c.source) })), restart });
  }
  function mount({ interaction, detail, ui }) {
    elements = { interaction, detail, ui };
    ui.configureSimulation(latestMeta.simulation);
    if (latestFrame) ui.observeSimulation(latestFrame.status);
    interaction.classList.add('notebook-intro'); detail.classList.add('notebook-window');
    const info = notebook.metadata.metalbrew;
    const category = catalog[sceneCategory(info.id)];
    const ordinal = String(category.items.findIndex((item) => item.id === info.id) + 1).padStart(2, '0');
    interaction.innerHTML = `<div class="breadcrumb">${escape(category.title)} <span>›</span> ${ordinal} ${escape(info.title)}</div>${sceneIntroduction(marked.parse(page.intro), 'notebook-introduction')}${featureTags(sceneEntry(info.id))}<div class="notebook-inputs">${(stage ? [
      ...(latestMeta.mode === 'dynamics' ? [['external_force', '外力拖拽', '直接拖动右臂施加外力，松开即撤去。']] : []),
      ['tcp_target', '3D 手柄', '设置目标位姿，由 Python 读取并执行。'],
    ] : []).map(([key, title, description]) => `<div class="notebook-input-group"><label class="notebook-input"><span><strong>${title}</strong><small>${description}</small></span><input type="checkbox" role="switch" data-input="${key}" ${inputEnabled[key] ? 'checked' : ''} aria-label="${title}"></label>${key === 'external_force' ? `<label class="notebook-force" ${inputEnabled.external_force ? '' : 'hidden'}><span>拖拽力度 <output>${forceStrength.toFixed(2)}×</output></span><input type="range" class="range-detents" data-force min="${forceConfig.min}" max="${forceConfig.max}" step="0.01" value="${forceStrength}" aria-label="拖拽力度" title="默认 ${forceConfig.default.toFixed(2)}×" style="--range-default:calc(9px + (100% - 18px) * ${(forceConfig.default - forceConfig.min) / (forceConfig.max - forceConfig.min)})"></label>` : ''}</div>`).join('')}</div>${stage ? `${resetSceneButton()}` : ''}`;
    detail.innerHTML = `<header class="notebook-toolbar"><div class="notebook-window-actions"><div class="notebook-execution">${button('run-all', '从头运行', Play, 'notebook-traffic green')}<div class="notebook-running" aria-hidden="true" inert><span class="notebook-running-label">正在运行 Python</span><button type="button" data-nb="stop" aria-label="停止运行">${Square({ theme: 'filled', size: 14, fill: 'currentColor' })}<span>停止</span></button></div></div>${button('download', '下载笔记本', Download, 'notebook-traffic yellow')}${button('reset', '重置笔记本', Refresh, 'notebook-traffic red')}</div><strong>Notebook</strong></header><div class="notebook-status" role="status"></div><div class="notebook-document">${notebook.cells.map((c) => c.cell_type === 'markdown' ? `<article class="notebook-markdown">${marked.parse(sourceText(c.source))}</article>` : `<section class="notebook-cell" data-cell="${c.id}"><header><span class="cell-heading"><button type="button" class="cell-collapse" data-nb="toggle-cell" aria-controls="source-${c.id}" aria-label="收起单元格" title="收起单元格" aria-hidden="true" inert>${glyph(Up, 14)}</button>Python <small class="cell-state"></small></span><div>${button('run-cell', '运行单元格', Play, 'cell-action')}${button('copy-cell', '复制代码', Copy, 'cell-action')}</div></header><div class="cell-source" id="source-${c.id}"><div class="cell-editor"></div><button type="button" class="cell-expand" data-nb="toggle-cell" aria-controls="source-${c.id}" aria-expanded="false" aria-hidden="true" inert>展开单元格 ${glyph(Down, 14)}</button></div><div class="cell-output" aria-label="单元格输出" hidden></div></section>`).join('')}</div>`;
    for (const c of notebook.cells) {
      if (c.cell_type !== 'code') continue;
      const row = detail.querySelector(`[data-cell="${c.id}"]`);
      const editor = new EditorView({ parent: row.querySelector('.cell-editor'), state: EditorState.create({ doc: sourceText(c.source), extensions: [EditorView.lineWrapping, wrappedIndent, EditorState.tabSize.of(4), lineNumbers(), history(), drawSelection(), highlightActiveLine(), highlightActiveLineGutter(), indentOnInput(), bracketMatching(), closeBrackets(), autocompletion(), python(), syntaxHighlighting(highlight), theme.of(editorThemes[currentTheme()]), keymap.of([indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap]), EditorView.updateListener.of((update) => { if (update.docChanged) c.source = update.state.doc.toString(); if (update.docChanged || update.heightChanged) requestAnimationFrame(() => { if (!disposed) updateFold(c.id); }); }), EditorView.contentAttributes.of({ 'aria-label': `${info.title} Python 代码` })] }) });
      editors.set(c.id, editor);
      foldObserver.observe(editor.dom);
      updateFold(c.id);
    }
    follow = createNotebookFollow(interaction.parentElement, detail.querySelector('.notebook-toolbar'));
    detail.onclick = async (event) => {
      const action = event.target.closest('[data-nb]')?.dataset.nb;
      if (!action) return;
      const id = event.target.closest('[data-cell]')?.dataset.cell;
      if (action === 'run-all') { if (busy) stop(); else run(notebook.cells.filter((c) => c.cell_type === 'code'), true); }
      else if (action === 'stop') stop();
      else if (action === 'run-cell') run([notebook.cells.find((c) => c.id === id)], false);
      else if (action === 'toggle-cell') {
        const c = notebook.cells.find((item) => item.id === id);
        c.metadata ??= {}; c.metadata.metalbrew ??= {};
        c.metadata.metalbrew.collapsed = !c.metadata.metalbrew.collapsed;
        updateFold(id);
      } else if (action === 'copy-cell') {
        const text = editors.get(id).state.doc.toString();
        try { await copyText(text); ui.toast('已复制代码'); } catch { ui.toast('复制失败，请选中代码复制'); }
      } else if (action === 'download') {
        const blob = new Blob([JSON.stringify(notebook, null, 2)], { type: 'application/x-ipynb+json' });
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url; link.download = `${info.id}.ipynb`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (action === 'reset' && !busy) {
        follow.cancel();
        for (const c of notebook.cells) if (c.cell_type === 'code') { const saved = original.cells.find((x) => x.id === c.id); c.source = structuredClone(saved.source); c.metadata = structuredClone(saved.metadata || {}); }
        clearOutputs(); send('reset'); targetMatrix = null;
        for (const c of notebook.cells) if (c.cell_type === 'code') { const editor = editors.get(c.id); editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: sourceText(c.source) } }); updateFold(c.id); }
        ui.toast('已恢复整个笔记本');
      }
    };
    widgetUI = createWidgets({ detail, send, busy: () => busy });
    interaction.oninput = ({ target }) => {
      if (!target.hasAttribute('data-force')) return;
      let value = Number(target.value);
      if (Math.abs(value - forceConfig.default) < 0.035) value = forceConfig.default;
      forceStrength = value; target.value = value;
      target.setAttribute('aria-valuetext', `${value.toFixed(2)} 倍`);
      interaction.querySelector('.notebook-force output').textContent = `${value.toFixed(2)}×`;
      if (forceInput) forceInput.strength = value;
    };
    interaction.onchange = ({ target }) => {
      if (!target.dataset.input) return;
      inputEnabled[target.dataset.input] = target.checked;
      updateInputs();
    };
    if (stage && latestMeta.mode === 'dynamics') forceInput = inputsModule.createForceInput(stage, () => visual, (value) => send('drag', { value }));
    setBusy(false);
  }
  function updateInputs() {
    if (!stage) return;
    if (forceInput) {
      forceInput.enabled = inputEnabled.external_force;
      forceInput.strength = forceStrength;
      elements.interaction.querySelector('.notebook-force').hidden = !inputEnabled.external_force;
      if (!inputEnabled.external_force) forceInput.cancel();
    }
    const p = latestFrame;
    if (!p) return;
    const targetPose = targetMatrix ??= inputsModule.initialTarget(latestMeta, latestFrame);
    stage.setHandles(inputEnabled.tcp_target, [null, targetPose], (side, pose) => {
      if (side !== 1) return;
      targetMatrix = pose;
      const values = [pose[0][3], pose[1][3], pose[2][3], ...pose.slice(0, 3).flatMap((row) => row.slice(0, 3))];
      send('target', { pose: values });
    }, [false, true]);
  }
  let latestMeta;
  startRuntime();
  return { ready: Promise.all([ready, inputsReady]).then(([value, module]) => { latestMeta = value.meta; inputsModule = module; return value; }), mount, resetScene() { stop(); targetMatrix = null; send('reset-scene'); }, enableInputs() { updateInputs(); send('activate'); runAutorun(); }, attach(model) { visual = model; visual.update(latestFrame); }, dispose({ preserveUI = false } = {}) {
    unobserveTheme(); follow?.dispose(); foldObserver.disconnect();
    disposed = true; readyReject(new DOMException('场景已切换', 'AbortError')); clearTimeout(stopTimer); runtime.disconnect(generation);
    for (const status of cellStates.values()) clearTimeout(status.timer);
    cellStates.clear();
    widgetUI?.dispose();
    forceInput?.dispose(); stage?.setHandles(false);
    const releaseUI = () => {
      for (const editor of editors.values()) editor.destroy();
      editors.clear();
      if (elements) elements.interaction.oninput = elements.interaction.onchange = elements.detail.onclick = null;
    };
    if (preserveUI) return releaseUI;
    releaseUI();
  } };
}
