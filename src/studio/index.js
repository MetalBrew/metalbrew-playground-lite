import './style.css';
import '../notebook/style.css';
import { Marked } from 'marked';
import Check from '@icon-park/svg/es/icons/CheckOne';
import Code from '@icon-park/svg/es/icons/FileCode';
import Motion from '@icon-park/svg/es/icons/AssemblyLine';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Database from '@icon-park/svg/es/icons/Data';
import Menu from '@icon-park/svg/es/icons/HamburgerButton';
import Box from '@icon-park/svg/es/icons/Dropbox';
import Right from '@icon-park/svg/es/icons/ArrowRight';
import Plus from '@icon-park/svg/es/icons/Plus';
import Import from '@icon-park/svg/es/icons/Download';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Delete from '@icon-park/svg/es/icons/Delete';
import Key from '@icon-park/svg/es/icons/Key';
import Info from '@icon-park/svg/es/icons/Info';
import History from '@icon-park/svg/es/icons/History';
import Back from '@icon-park/svg/es/icons/ArrowLeft';
import Send from '@icon-park/svg/es/icons/ArrowUp';
import Square from '@icon-park/svg/es/icons/Square';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Down from '@icon-park/svg/es/icons/Down';
import { sceneIntroduction, updateScrollEdges } from '../ui.js';
import { playbackControls, playbackTime, updatePlaybackButton } from '../playback-controls.js';
import { featureTags } from '../scene-features.js';
import { sceneEntry } from '../scenes/index.js';
import { createPythonEditor, codeFoldButton, updateCodeFold } from '../python/editor.js';
import { createStudioRuntime } from './runtime.js';
import { studioState as state, commitMotion, uniqueName } from './store.js';
import { loadAPI, saveAPI, listModels, testModel } from './api.js';
import { createHarness } from './harness.js';
import { formatDirect } from './direct.js';

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const markdown = new Marked({ renderer: { html: (token) => escape(token.text) } });
function rich(text) {
  const template = document.createElement('template'); template.innerHTML = markdown.parse(text || '');
  for (const link of template.content.querySelectorAll('a')) {
    if (!/^https?:\/\//i.test(link.getAttribute('href') || '')) link.removeAttribute('href');
    link.target = '_blank'; link.rel = 'noopener noreferrer';
  }
  for (const image of template.content.querySelectorAll('img')) image.replaceWith(document.createTextNode(image.alt));
  return template.innerHTML;
}
const glyph = (symbol, size = 17) => `<span class="icon" aria-hidden="true">${symbol({ theme: symbol === Play ? 'filled' : 'outline', size, fill: 'currentColor', strokeWidth: 3 }).replace(/<\?xml[^>]*>/g, '')}</span>`;
const button = (action, label, symbol, className = '', disabled = false) => `<button type="button" data-studio="${action}" class="${className}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${symbol ? glyph(symbol) : ''}<span>${label}</span></button>`;
const toolNames = { list_files: '查看工作环境', read_file: '读取文件', write_file: '创建动作脚本', copy_file: '复制动作脚本', run_python: '运行测试', deliver_motion: '完成', deliver_direct_motion: '直写校验', write_direct_frames: '写入关节帧' };
const toolIcons = { write_file: Code, copy_file: Code, run_python: Terminal, deliver_motion: Check, deliver_direct_motion: Database, write_direct_frames: Code };
function toolStatus(call, symbol = toolIcons[call.name] || Code) {
  const label = call.delivered ? '完成' : toolNames[call.name] || call.name, running = call.state === 'running';
  return `${glyph(running ? Refresh : call.delivered ? Check : symbol, 14)}<span class="studio-tool-label"${running ? ` aria-label="${escape(label)}"` : ''}>${running ? [...label].map((char, index) => `<span aria-hidden="true" style="--wave-delay:${index * 75}ms">${escape(char)}</span>`).join('') : escape(label)}</span>`;
}
const modes = [
  ['script', '脚本', '模型编写 Python 脚本，Studio 运行脚本生成动作。'],
  ['direct', '直写', '模型逐行写出覆盖完整动作的关节角序列，包括每个动作阶段和中间变化。Studio 只补齐相邻样本间的播放帧。'],
];
const motionBadges = (mode, version) => `<span class="studio-badges"><span class="studio-badge">${version}</span>${mode === 'direct' ? '<span class="studio-badge studio-direct-badge">直写</span>' : ''}</span>`;
const sendButton = (busy) => busy ? button('stop', '停止生成', Square, 'studio-send studio-stop') : `<button type="submit" class="studio-send" title="发送描述" aria-label="发送描述">${glyph(Send, 23)}</button>`;
const trackFor = (action) => `${action.id}:${action.metadata.version}`;

export function createStudio({ page, environment, stage, generation, resource, progress, onError }) {
  let elements, visual, latestFrame, robot, simulation, disposed = false, busy = false, controller, editor, observer, chatObserver;
  let previews = [], visiblePanel, chatSession, revealPanel = false, renderVersion = 0;
  const chatItems = new Map(), actionRows = new Map();
  let config = loadAPI(), models = [], apiStatus = '', modelRequest, modelTimer, apiTesting = false, apiFetching = false, apiVerified = false;
  let playback = { time: 0, playing: false }, compileError = '', validation = null, streaming = '', compilingAction = false;
  const runtime = createStudioRuntime(environment, generation, { message(data) {
    if (disposed) return;
    if (data.type === 'download') resource(data);
    else if (data.type === 'progress') progress(data.step, data.status);
    else if (data.type === 'snapshot') { latestFrame = data; if (visual) { visual.update(data); stage.update(); } elements?.ui.observeSimulation(data.status); }
    else if (data.type === 'loaded') { robot = data.robot; simulation = data.simulation; elements?.ui.configureSimulation(data.simulation); updatePlayback(); }
    else if (data.type === 'playback') { playback = data; updatePlayback(); }
    else if (data.type === 'playback-error') onError(data.message);
    else if (data.type === 'validation-progress') { const node = elements?.detail.querySelector('.studio-progress'); if (node) node.textContent = `仿真验证 ${data.time.toFixed(1)} / ${data.duration.toFixed(1)} 秒`; }
  }, error: (error) => { if (!disposed) onError(error.message); } });
  const harness = createHarness({ robot: () => robot, skills: page.skills, robotGuide: page.robotGuide, examples: page.examples, actions: () => state.actions, async compile(source, mode) {
    const task = runtime.call('compile', { source, mode }); updatePlayback();
    try { return await task; } finally { updatePlayback(); }
  }, deliver(input) { const action = commitMotion(input); renderList(); return action; } });
  const ready = runtime.ready.then(async (data) => {
    robot = data.robot;
    if (!state.initialized) {
      const compiled = [];
      for (const example of page.examples) {
        const prepared = data.examples?.find((entry) => entry.id === example.id && entry.source === example.source && (entry.mode ?? 'script') === (example.mode ?? 'script'));
        const result = prepared?.result || await runtime.call('compile', { source: example.source, mode: example.mode });
        if (!result.report.passed) throw new Error(`示例 ${example.name} 验证失败：${JSON.stringify(result.report.errors)}`);
        compiled.push({ example, result });
        progress('examples', compiled.length / page.examples.length);
      }
      if (disposed) throw new DOMException('场景已切换', 'AbortError');
      for (const { example, result } of compiled.reverse()) {
        const action = commitMotion({ source: example.source, result, name: example.name });
        action.id = example.id; action.metadata.id = example.id; action.readonly = true;
      }
      state.initialized = true;
    }
    progress('examples', 'done');
    return data;
  });

  const selected = () => state.actions.find((a) => a.id === state.selected);
  const playbackAvailable = () => !!robot && runtime.available && (!busy || !!controller);
  function destroyEditor() { observer?.disconnect(); observer = null; editor?.destroy(); editor = null; for (const preview of previews) preview.editor.destroy(); previews = []; }
  function fold() {
    const row = elements?.detail.querySelector('.notebook-cell');
    if (row && editor) updateCodeFold(row, editor, state.drafts.get(state.selected)?.folded ?? true, '[data-studio="fold"]', 9);
  }
  function stop() { controller?.abort(); runtime.cancel(); }
  function setBusy(value) {
    busy = value;
    syncComposer(elements?.detail.querySelector('.studio-composer'));
    renderList(); void renderPanel();
  }
  function syncComposer(composer) {
    if (!composer) return;
    const input = composer.querySelector('textarea'), mode = state.session?.mode || 'script';
    if (input.value !== (state.session?.draft || '')) input.value = state.session?.draft || '';
    input.disabled = busy;
    const send = composer.querySelector('.studio-send');
    if (send.classList.contains('studio-stop') !== busy) send.outerHTML = sendButton(busy);
    for (const toggle of composer.querySelectorAll('[data-studio-mode]')) {
      toggle.disabled = busy;
      toggle.setAttribute('aria-pressed', String(toggle.dataset.studioMode === mode));
    }
  }
  function updateLibraryMask() {
    updateScrollEdges(elements.library.querySelector('.studio-actions'));
  }
  function renderList() {
    if (!elements) return;
    const list = elements.library.querySelector('.studio-actions'), panels = elements.detail.parentElement;
    const previousHeight = elements.library.offsetHeight;
    const pinned = state.panel === 'chat' && !elements.detail.hidden && Math.abs(elements.detail.getBoundingClientRect().bottom - panels.getBoundingClientRect().bottom) < 2;
    const offsets = new Map([...actionRows].map(([id, row]) => [id, row.offsetTop]));
    const rows = state.actions.map((action) => {
      const row = actionRows.get(action.id) || document.createElement('div');
      const active = state.panel === 'action' && state.selected === action.id;
      row.className = 'studio-action-row';
      const content = `<button type="button" data-motion="${escape(action.id)}" class="catalog-item studio-action"><span class="catalog-label">${escape(action.metadata.name)}</span>${motionBadges(action.metadata.mode, action.readonly ? 'Demo' : `v${action.metadata.version}`)}</button>${!action.readonly ? `<button type="button" data-delete-motion="${escape(action.id)}" class="studio-icon studio-danger" title="删除 ${escape(action.metadata.name)}" aria-label="删除 ${escape(action.metadata.name)}" ${busy ? 'disabled' : ''}>${glyph(Delete, 15)}</button>` : ''}`;
      if (row.dataset.content !== content) { row.innerHTML = content; row.dataset.content = content; }
      row.firstElementChild.classList.toggle('active', active); row.firstElementChild.setAttribute('aria-pressed', String(active));
      actionRows.set(action.id, row); return row;
    });
    const retained = new Set(rows);
    for (const [id, row] of actionRows) if (!retained.has(row)) { row.remove(); actionRows.delete(id); }
    let nextRow = list.firstElementChild;
    for (const row of rows) {
      if (row !== nextRow) list.insertBefore(row, nextRow);
      nextRow = row.nextElementSibling;
    }
    updateLibraryMask();
    const create = elements.library.querySelector('[data-studio="new"]'), active = ['chat', 'settings', 'history'].includes(state.panel);
    create.classList.toggle('active', active); create.setAttribute('aria-pressed', String(active));
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const [id, row] of actionRows) {
        const top = offsets.get(id);
        if (top !== undefined && top === row.offsetTop) continue;
        row.animate([{ opacity: top === undefined ? 0 : 1, translate: `0 ${top === undefined ? 6 : top - row.offsetTop}px` }, { opacity: 1, translate: '0 0' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    }
    if (pinned) panels.scrollTop += elements.library.offsetHeight - previousHeight;
    elements.library.querySelector('[data-studio="import"]').disabled = busy;
  }
  function heading(title, actions = '') {
    return `<header class="studio-heading"><h2>${escape(title)}</h2><div class="studio-heading-actions">${actions}</div></header>`;
  }

  function pageHeading(title) {
    return `<header class="studio-heading studio-page-heading">${button('back', '返回创作', Back, 'studio-back studio-icon')}<h2>${escape(title)}</h2></header>`;
  }
  function motionTitle(action, version = action.metadata.version, mode = action.metadata.mode) {
    return `<div class="studio-motion-info"><span class="studio-motion-label">${glyph(Motion, 15)} 动作</span><h2>${escape(action.metadata.name)} ${motionBadges(mode, action.readonly ? 'Demo' : `v${version}`)}</h2><small>${Number(action.report.metrics.duration.toFixed(1))}s · ${action.report.metrics.frames} 帧</small></div>`;
  }
  function reportHTML(report) {
    if (!report || (report.passed && !report.warnings.length)) return '';
    return `<details class="studio-validation" ${report.passed ? '' : 'open'}><summary class="${report.passed ? 'success' : 'error'}">${report.passed ? `验证通过 · ${report.warnings.length} 条提示` : `${report.errors.length} 项待修正`}<span>${report.passed ? '展开查看提示' : '展开查看定位信息'}</span></summary><pre>${escape(JSON.stringify(report, null, 2))}</pre></details>`;
  }
  function renderAction() {
    const action = selected();
    if (!action) { state.panel = 'none'; return renderPanel(); }
    const draft = state.drafts.get(action.id), stale = draft?.version && draft.version !== action.metadata.version, duration = action.report.metrics.duration;
    const direct = action.metadata.mode === 'direct', language = direct ? 'JSON' : 'Python';
    elements.detail.innerHTML = `<header class="studio-motion-heading">${motionTitle(action)}</header><div class="studio-body">${playbackControls(duration, '动作', { step: 0.01, disabled: !playbackAvailable() })}<div class="studio-source-heading"><strong>${direct ? '关节数据' : '动作脚本'}</strong><span>${stale ? `草稿版本已变化` : ''}</span></div><section class="notebook-cell"><header><span class="cell-heading">${codeFoldButton(false, 'data-studio="fold"', 'studio-action-source')}${language}</span><div>${!action.readonly ? button('regenerate', '重新生成动作', null, 'cell-action studio-regenerate', busy) : ''}</div></header><div class="cell-source" id="studio-action-source"><div class="cell-editor"></div>${codeFoldButton(true, 'data-studio="fold"', 'studio-action-source')}</div></section><p class="studio-progress" role="status">${compilingAction ? '正在编译与验证…' : ''}</p>${compileError ? `<pre class="studio-error">${escape(compileError)}</pre>` : ''}${reportHTML(validation || action.report)}<div class="studio-action-tools">${button('export', '导出', null, '', busy)}</div></div>`;
    editor = createPythonEditor({ parent: elements.detail.querySelector('.cell-editor'), source: draft?.source ?? action.source, readonly: action.readonly || busy, language, label: `${action.metadata.name} ${language} 源文件`, change(value) { state.drafts.set(action.id, { ...state.drafts.get(action.id), source: value, version: state.drafts.get(action.id)?.version ?? action.metadata.version }); }, measure: fold });
    const row = elements.detail.querySelector('.notebook-cell'); row.classList.add('is-measuring');
    observer = new ResizeObserver(fold); observer.observe(editor.dom); fold(); updatePlayback();
    requestAnimationFrame(() => requestAnimationFrame(() => row.classList.remove('is-measuring')));
  }
  function renderChat() {
    const previousComposer = elements.detail.querySelector('.studio-composer');
    const toolHeights = new Map([...elements.detail.querySelectorAll('[data-tool-group]')].map((group) => [group.dataset.toolGroup, { height: group.getBoundingClientRect().height, open: group.open }]));
    const session = state.session, events = session?.events || [], items = [];
    if (chatSession !== session?.id) { chatItems.clear(); chatSession = session?.id; }
    for (const [index, event] of events.entries()) {
      if (event.type === 'tool' && items.at(-1)?.type === 'tools') items.at(-1).events.push(event);
      else items.push(event.type === 'tool' ? { type: 'tools', events: [event], key: event.id } : { ...event, key: `${index}-${event.type}` });
    }
    const lastUser = items.findLastIndex((item) => item.type === 'user');
    const activeTools = busy ? items.slice(lastUser + 1).findLast((item) => item.type === 'tools') : null;
    const navigation = button('history', '会话', History, 'studio-tab studio-history-tab', busy) + button('settings', 'API', Key, 'studio-tab', busy) + (events.length ? button('new-session', '新会话', Plus, 'studio-tab studio-new-session', busy) : '');
    elements.detail.innerHTML = (events.length ? heading('生成新动作', navigation) : `<header class="studio-heading studio-welcome-heading"><div class="studio-heading-actions">${navigation}</div></header>`) + `<div class="studio-chat${events.length ? '' : ' is-empty'}"><div class="studio-messages" aria-live="polite">${events.length ? items.map((event) => {
      if (event.type === 'user') return `<article class="studio-message user" data-chat-item="${event.key}"><div>${escape(event.text)}</div></article>`;
      if (event.type === 'assistant') return `<article class="studio-message assistant" data-chat-item="${event.key}"><div class="notebook-markdown">${rich(event.text)}</div></article>`;
      if (event.type === 'delivery') {
        const action = state.actions.find((a) => a.id === event.id);
        return `<section class="studio-delivery" data-chat-item="${event.key}">${action ? motionTitle(action, event.version, event.mode) : `<div class="studio-motion-info"><span class="studio-motion-label">${glyph(Motion, 15)} 动作</span><h2>${escape(event.name)} ${motionBadges(event.mode, `v${event.version}`)}</h2><small>动作已删除</small></div>`}<div class="studio-delivery-controls"><button type="button" data-motion="${escape(event.id)}" class="studio-icon studio-details" aria-label="动作详情" title="动作详情" ${action ? '' : 'disabled'}>${glyph(Menu, 22)}</button><button type="button" data-play-motion="${escape(event.id)}" class="studio-play" aria-label="播放动作" title="播放动作" ${!action || !playbackAvailable() ? 'disabled' : ''}>${glyph(Play, 22)}</button></div></section>`;
      }
      if (event.type === 'error') return `<p class="studio-error" data-chat-item="${event.key}">${escape(event.text)}</p>`;
      const calls = event.events, current = calls.at(-1), source = calls.findLast((call) => call.source);
      const active = event === activeTools, groups = [];
      for (const call of calls) {
        if (groups.at(-1)?.at(-1).name === call.name) groups.at(-1).push(call);
        else groups.push([call]);
      }
      const count = groups.at(-1).length, expanded = active || !!calls[0].expanded;
      const completed = calls.findLast((call) => call.delivered);
      const status = active ? { name: '正在思考', state: 'running' } : completed || current;
      const generation = calls.findLast((call) => ['run_python', 'deliver_direct_motion'].includes(call.name));
      const generating = active && generation?.state === 'running', compiled = generation?.state === 'done';
      const sourceId = source ? `studio-chat-source-${escape(source.id)}` : '';
      return `<div class="studio-tool-event" data-chat-item="${escape(event.key)}" data-progress="${escape(current.id)}-${current.state}-${active}" data-tool-count="${!active && count > 1 ? count : 0}"><details data-tool-group="${escape(event.key)}" class="studio-tool ${status.state}${!active && completed ? ' studio-completion' : ''}" ${expanded ? 'open' : ''}><summary aria-expanded="${expanded}" aria-busy="${active}">${toolStatus(status)}${!active && count > 1 ? `<span class="studio-tool-count" aria-label="${count} 次">${count}</span>` : ''}${glyph(Down, 12)}</summary><div class="studio-tool-calls">${groups.map((group) => {
        const call = group.at(-1);
        return `<details class="studio-tool-call ${call.state}" data-call-group="${escape(group[0].id)}" data-tool-count="${group.length > 1 ? group.length : 0}"><summary aria-busy="${call.state === 'running'}">${toolStatus(call)}${call.rows !== undefined ? `<span class="studio-tool-rows" data-frame-progress="${escape(call.id)}">${call.rows} 行</span>` : ''}${group.length > 1 ? `<span class="studio-tool-count" aria-label="${group.length} 次">${group.length}</span>` : ''}</summary>${group.map((entry) => entry.result ? `<pre>${escape(JSON.stringify(entry.result, null, 2))}</pre>` : '').join('')}</details>`;
      }).join('')}</div></details>${source ? `<section class="notebook-cell studio-tool-source" data-chat-asset="source-${escape(source.id)}" data-tool-source="${escape(source.id)}"><header><span class="cell-heading">${codeFoldButton(false, 'data-studio="fold-tool"', sourceId)}Python</span></header><div class="cell-source" id="${sourceId}"><div class="cell-editor"></div>${codeFoldButton(true, 'data-studio="fold-tool"', sourceId)}</div></section>` : ''}${generating || compiled ? `<div class="studio-tool studio-generated ${generating ? 'running' : 'done'}" data-chat-asset="generation-${escape(event.key)}" data-progress="${generating ? 'running' : 'done'}" role="status"><div class="studio-status-row">${toolStatus({ name: generating ? '正在生成动作' : '已生成动作', state: generating ? 'running' : 'done' }, Database)}</div></div>` : ''}</div>`;
    }).join('') : `<div class="studio-welcome"><h2>一句话，<br>描述新动作。</h2><div class="studio-suggestions">${['举起右手，挥手告别', '做一个缓慢的双臂伸展', '轻轻鞠躬，然后自然回正'].map((text) => `<button type="button" data-suggestion="${escape(text)}"><span>${text}</span>${glyph(Right, 18)}</button>`).join('')}</div></div>`}<div class="studio-stream notebook-markdown">${escape(streaming)}</div></div><form class="studio-composer"><div class="studio-compose-surface"><div class="studio-modes" role="group" aria-label="动作生成模式">${modes.map(([mode, label, description]) => `<button type="button" data-studio-mode="${mode}" data-feature-title="${label}" data-feature-tooltip="${description}" aria-pressed="false">${label}${glyph(Info, 13)}</button>`).join('')}</div><div class="studio-compose-row"><textarea rows="1" aria-label="动作描述" placeholder="描述动作…">${escape(session?.draft || '')}</textarea>${sendButton(busy)}</div></div></form></div>`;
    if (busy && !activeTools) {
      const thinking = document.createElement('div');
      thinking.className = 'studio-tool studio-thinking running'; thinking.dataset.chatItem = 'thinking'; thinking.setAttribute('role', 'status');
      thinking.innerHTML = `<div class="studio-status-row" aria-busy="true">${toolStatus({ name: '正在思考', state: 'running' })}</div>`;
      elements.detail.querySelector('.studio-stream').before(thinking);
    }
    for (const group of elements.detail.querySelectorAll('[data-tool-group]')) {
      const previous = toolHeights.get(group.dataset.toolGroup);
      if (previous && previous.open !== group.open && !matchMedia('(prefers-reduced-motion: reduce)').matches) group.animate([{ height: `${previous.height}px` }, { height: `${group.getBoundingClientRect().height}px` }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    for (const row of elements.detail.querySelectorAll('[data-tool-source]')) {
      const event = events.find((e) => e.id === row.dataset.toolSource);
      const foldPreview = () => {
        const messages = row.closest('.studio-messages'), pinned = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 32;
        updateCodeFold(row, preview, event.folded ?? true, '[data-studio="fold-tool"]');
        if (pinned) messages.scrollTop = messages.scrollHeight;
      };
      const preview = createPythonEditor({ parent: row.querySelector('.cell-editor'), source: event.source, readonly: true, label: '生成的 Python 源码', measure: () => requestAnimationFrame(foldPreview) });
      previews.push({ editor: preview, event, fold: foldPreview }); foldPreview();
    }
    if (previousComposer) elements.detail.querySelector('.studio-composer').replaceWith(previousComposer);
    syncComposer(elements.detail.querySelector('.studio-composer'));
    resizeComposer(); updatePlayback();
    const now = performance.now();
    for (const item of elements.detail.querySelectorAll('[data-chat-item],[data-call-group],[data-chat-asset]')) {
      const key = item.dataset.chatItem ? `chat-${item.dataset.chatItem}` : item.dataset.callGroup ? `call-${item.dataset.callGroup}` : item.dataset.chatAsset;
      const previous = chatItems.get(key), signature = item.dataset.progress || 'message';
      const count = item.dataset.toolCount, entered = previous?.signature === signature ? previous.entered : now;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const badge = item.querySelector(':scope>summary>.studio-tool-count,:scope>.studio-tool>summary>.studio-tool-count');
        if (badge && previous?.count !== count) badge.animate([{ maxWidth: '0px', opacity: 0, scale: '.8' }, { maxWidth: '32px', opacity: 1, scale: '1' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
      if (now - entered < 280 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const target = item.querySelector(':scope > details > summary') || item;
        target.animate([{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }], { duration: 280, delay: entered - now, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
      chatItems.set(key, { signature, count, entered });
    }
    const messages = elements.detail.querySelector('.studio-messages'); if (events.length) messages.scrollTop = messages.scrollHeight;
  }
  function updateComposerOverlap() {
    const composer = elements?.detail.querySelector('.studio-composer');
    if (!composer) return;
    const chat = composer.parentElement;
    const overlap = `${Math.max(0, chat.getBoundingClientRect().bottom - composer.getBoundingClientRect().bottom)}px`;
    if (chat.style.getPropertyValue('--studio-composer-overlap') !== overlap) chat.style.setProperty('--studio-composer-overlap', overlap);
  }
  function resizeComposer() {
    const composer = elements?.detail.querySelector('.studio-composer'), input = composer?.querySelector('textarea');
    if (!input) return;
    input.style.height = 'auto'; input.style.height = `${input.scrollHeight}px`;
    composer.parentElement.style.setProperty('--studio-composer-height', `${composer.offsetHeight}px`);
    updateComposerOverlap();
  }
  function apiIndicator() {
    const loading = apiFetching || apiTesting, label = apiFetching ? '正在获取模型' : apiTesting ? '正在测试模型' : apiVerified ? '模型可用' : '尚未测试模型';
    return `<span class="studio-api-indicator${apiVerified ? ' success' : ''}${loading ? ' is-loading' : ''}" title="${label}" aria-label="${label}" role="status">${glyph(loading ? Refresh : Check, 20)}</span>`;
  }
  function updateAPIStatus() {
    const indicator = elements?.detail.querySelector('.studio-api-indicator');
    if (indicator) indicator.outerHTML = apiIndicator();
    const status = elements?.detail.querySelector('.studio-api-status'); if (status) status.textContent = apiStatus;
  }
  function renderSettings() {
    const availableModels = [...new Set([...models, ...(config.model ? [config.model] : [])])];
    elements.detail.innerHTML = pageHeading('配置API') + `<form class="studio-body studio-settings"><label>Base URL<input type="url" name="baseUrl" value="${escape(config.baseUrl)}" placeholder="https://api.openai.com/v1" required></label><label>API key<input type="password" name="apiKey" value="${escape(config.apiKey)}" placeholder="输入 API Key" autocomplete="off" required></label><label>模型<select name="model" size="4" aria-label="选择模型">${availableModels.length ? availableModels.map((model) => `<option value="${escape(model)}" ${model === config.model ? 'selected' : ''}>${escape(model)}</option>`).join('') : '<option value="" disabled>输入 Key 后自动获取模型</option>'}</select></label><div class="studio-settings-actions">${apiIndicator()}${button('test-api', '测试', null, '', busy || apiTesting)}<button type="submit" class="studio-primary">保存并返回</button></div><p class="studio-api-status" role="status">${escape(apiStatus)}</p></form>`;
  }
  function renderHistory() {
    elements.detail.innerHTML = pageHeading('会话') + `<div class="studio-body studio-history scroll-edge-fade">${state.sessions.length ? state.sessions.map((session) => `<div class="studio-history-row"><button type="button" data-session="${session.id}" ${busy ? 'disabled' : ''}><strong>${escape(session.title)}</strong><small>${new Date(session.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></button><button type="button" data-delete-session="${session.id}" class="studio-icon studio-danger" title="删除会话" aria-label="删除会话 ${escape(session.title)}" ${busy ? 'disabled' : ''}>${glyph(Delete, 15)}</button></div>`).join('') : `<div class="studio-empty-history">${glyph(Box, 54)}<p>还没有会话</p></div>`}</div>`;
    const list = elements.detail.querySelector('.studio-history');
    list.onscroll = () => updateScrollEdges(list);
    updateScrollEdges(list);
  }
  async function renderPanel() {
    if (!elements || disposed) return;
    const changed = visiblePanel !== state.panel || (state.panel === 'chat' && chatSession !== state.session?.id), version = ++renderVersion;
    if (changed) revealPanel = true;
    const messages = elements.detail.querySelector('.studio-messages');
    const starting = state.panel === 'chat' && messages?.querySelector('.studio-welcome') && state.session?.events.length;
    if ((changed || starting) && !elements.detail.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const outgoing = starting ? [messages] : [...elements.detail.children];
      await Promise.allSettled(outgoing.map((child) => child.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 -4px' }], { duration: 110, easing: 'ease-out' }).finished));
      if (disposed || version !== renderVersion) return;
    }
    const update = () => {
      destroyEditor();
      elements.detail.classList.toggle('is-agent', state.panel === 'chat');
      elements.detail.classList.toggle('is-empty-chat', state.panel === 'chat' && !state.session?.events.length);
      elements.detail.classList.toggle('is-history', state.panel === 'history');
      elements.detail.hidden = !['action', 'chat', 'settings', 'history'].includes(state.panel);
      if (state.panel === 'action') renderAction();
      else if (state.panel === 'chat') renderChat();
      else if (state.panel === 'settings') renderSettings();
      else if (state.panel === 'history') renderHistory();
      else elements.detail.innerHTML = '';
    };
    if (changed || starting || state.panel === 'action') elements.ui.animateLayout([elements.detail], update);
    else update();
    if ((changed || starting) && !elements.detail.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const incoming = starting ? [elements.detail.querySelector('.studio-messages')] : [...elements.detail.children];
      for (const child of incoming) child.animate([{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    visiblePanel = state.panel;
    if (revealPanel && !elements.detail.hidden) {
      const panel = state.panel;
      Promise.allSettled(elements.detail.getAnimations().map((animation) => animation.finished)).then(() => {
        if (!disposed && version === renderVersion && state.panel === panel) {
          revealPanel = false; elements.detail.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        }
      });
    }
  }
  function openNew(force = false) {
    if ((force && busy) || (!force && state.panel === 'chat')) return;
    runtime.send('pause');
    if (force || !state.session) state.session = { id: crypto.randomUUID(), title: '', createdAt: new Date().toISOString(), messages: [], events: [], draft: '' };
    state.panel = 'chat'; renderList(); void renderPanel().then(() => elements?.detail.querySelector('textarea')?.focus());
  }
  function openAction(id) { const draft = state.drafts.get(id), action = state.actions.find((a) => a.id === id); if (draft?.version && draft.version !== action?.metadata.version) state.drafts.delete(id); runtime.send('pause'); state.selected = id; state.panel = 'action'; compileError = ''; validation = null; renderList(); renderPanel(); }
  function updatePlayback() {
    if (!elements) return;
    const available = playbackAvailable();
    for (const control of elements.detail.querySelectorAll('[data-play-motion],.demo-toggle')) {
      const action = control.dataset.playMotion ? state.actions.find((clip) => clip.id === control.dataset.playMotion) : selected();
      const matches = action && playback.track === trackFor(action);
      const playing = matches && playback.playing, ended = matches && !playing && playback.time >= action.report.metrics.duration;
      control.disabled = !action || !available;
      updatePlaybackButton(control, '动作', playing, ended);
    }
    if (state.panel !== 'action') return;
    const action = selected(), time = action && playback.track === trackFor(action) ? playback.time : 0;
    const range = elements.detail.querySelector('.demo-seek');
    if (range) { range.disabled = !available; if (!range.matches(':active')) range.value = time; }
    const label = elements.detail.querySelector('.demo-time'); if (label) label.textContent = playbackTime(time);
  }
  function playMotion(id) {
    const clip = state.actions.find((action) => action.id === id); if (!clip || !playbackAvailable()) return;
    const track = trackFor(clip), same = playback.track === track;
    if (same && playback.playing) runtime.send('pause');
    else runtime.send('play', { track, positions: clip.positions, loop: clip.loop, time: same && playback.time < clip.report.metrics.duration ? playback.time : 0 });
  }
  async function compileAction() {
    const action = selected(); if (!action || busy) return;
    const draft = state.drafts.get(action.id);
    if (draft?.version && draft.version !== action.metadata.version) { compileError = '动作已更新，请重新打开当前版本后修改。'; renderPanel(); return; }
    const source = draft?.source ?? action.source;
    compileError = ''; validation = null; compilingAction = true; setBusy(true);
    try {
      const result = await runtime.call('compile', { source, mode: action.metadata.mode }); validation = result.report;
      if (disposed || !result.report.passed) return;
      const next = commitMotion({ source, result, name: action.metadata.name, actionId: action.id, baseVersion: action.metadata.version });
      state.drafts.delete(action.id);
      state.selected = next.id;
    } catch (error) { if (!disposed) compileError = error.message; }
    finally { compilingAction = false; if (!disposed) setBusy(false); }
  }
  async function sendMessage() {
    if (busy || !state.session?.draft.trim()) return;
    if (!config.apiKey || !config.model) { state.panel = 'settings'; renderPanel(); return; }
    const session = state.session, text = session.draft.trim(); session.draft = '';
    if (!session.messages.length) { session.title = text.slice(0, 36); state.sessions.unshift(session); }
    session.messages.push({ role: 'user', content: text }); session.events.push({ type: 'user', text });
    const responseStart = session.events.length;
    controller = new AbortController(); streaming = ''; setBusy(true);
    try {
      const result = await harness.run({ config: { ...config }, session, mode: session.mode, signal: controller.signal, event(event) {
        if (disposed) return;
        if (event.type === 'text') { streaming = event.text; const node = elements.detail.querySelector('.studio-stream'); if (node) { node.textContent = streaming; const messages = node.parentElement; messages.scrollTop = messages.scrollHeight; } return; }
        if (event.type === 'assistant') { streaming = ''; if (event.text) session.events.push(event); }
        else if (event.type === 'tool') {
          const index = session.events.findIndex((e) => e.type === 'tool' && e.id === event.id);
          if (index < 0) session.events.push(event);
          else {
            const previous = session.events[index];
            session.events[index] = event;
            if (event.rows !== undefined && event.state === previous.state) {
              const counter = elements.detail.querySelector(`[data-frame-progress="${CSS.escape(event.id)}"]`);
              if (counter) counter.textContent = `${event.rows} 行`;
              return;
            }
          }
        }
        else session.events.push(event);
        if (state.panel === 'chat' && state.session === session) renderPanel();
      } });
      if (!result.delivered) {
        const response = session.events.slice(responseStart);
        if (!response.some((event) => event.type === 'assistant') || response.some((event) => event.type === 'tool' && ['write_file', 'copy_file', 'run_python', 'deliver_motion', 'deliver_direct_motion', 'write_direct_frames'].includes(event.name))) session.events.push({ type: 'error', text: '本轮未交付动作，临时文件已清理。可以继续描述或调整要求。' });
      }
    } catch (error) { session.events.push({ type: 'error', text: error.name === 'AbortError' ? '已停止，未交付内容已清理。' : error.message }); }
    finally { streaming = ''; controller = null; if (!disposed) setBusy(false); }
  }
  function readConfig() {
    const form = elements.detail.querySelector('.studio-settings');
    if (!form) return;
    for (const key of ['baseUrl', 'apiKey', 'model']) config[key] = form.elements[key].value.trim();
    saveAPI(config);
  }
  async function refreshModels() {
    readConfig(); modelRequest?.abort(); const request = modelRequest = new AbortController();
    if (!config.apiKey || !config.baseUrl) { apiFetching = false; updateAPIStatus(); return; }
    apiFetching = true; apiStatus = ''; updateAPIStatus();
    try {
      models = await listModels({ ...config }, request.signal);
      if (request !== modelRequest || disposed) return;
      if (!models.includes(config.model)) { config.model = models[0] || ''; apiVerified = false; }
      saveAPI(config);
    } catch (error) { if (error.name === 'AbortError' || request !== modelRequest) return; apiStatus = error.message; }
    finally { if (request === modelRequest) { apiFetching = false; if (!disposed) updateAPIStatus(); } }
    if (!disposed && state.panel === 'settings') {
      const select = elements.detail.querySelector('[name="model"]');
      if (select) { select.replaceChildren(...models.map((name) => new Option(name, name, false, name === config.model))); }
      updateAPIStatus();
    }
  }
  async function exportActions() {
    const actions = [selected()].filter(Boolean); if (!actions.length || busy) return;
    setBusy(true);
    try {
      const bytes = await runtime.call('export', actions.map((a) => ({ id: a.id, metadata: a.metadata, source: a.source, npz: Array.from(a.npz) })));
      const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'application/zip' })), link = document.createElement('a');
      link.href = url; link.download = `${selected().metadata.name}.zip`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { onError(error.message); } finally { if (!disposed) setBusy(false); }
  }
  function mount(panels) {
    elements = panels; elements.ui.configureSimulation(simulation);
    elements.interaction.classList.add('studio-intro'); elements.detail.classList.add('studio-window');
    elements.interaction.innerHTML = `<div class="breadcrumb">创意工坊 <span>›</span> 01 动作生成</div>${sceneIntroduction(markdown.parse(page.intro), 'studio-introduction')}${featureTags(sceneEntry('C01_motion_generation'))}`;
    elements.library = document.createElement('section'); elements.library.className = 'glass panel studio-library';
    elements.library.setAttribute('aria-label', '动作列表'); elements.interaction.after(elements.library);
    elements.library.innerHTML = `<div class="studio-library-heading"><h2>动作列表</h2>${button('import', '导入', Import, 'studio-import-button')}</div>${button('new', '新动作', Plus, 'catalog-item studio-new')}<div class="catalog-items studio-actions scroll-edge-fade"></div><input type="file" class="studio-import" accept=".zip" hidden>`;
    elements.library.querySelector('.studio-actions').addEventListener('scroll', updateLibraryMask, { passive: true });
    const sidebar = elements.detail.parentElement;
    sidebar.addEventListener('scroll', updateComposerOverlap, { passive: true });
    let detailWidth;
    chatObserver = new ResizeObserver(() => {
      const width = elements.detail.clientWidth;
      if (width !== detailWidth) { detailWidth = width; resizeComposer(); }
      else updateComposerOverlap();
      updateLibraryMask();
      const history = elements.detail.querySelector('.studio-history');
      if (history) updateScrollEdges(history);
    });
    for (const panel of [sidebar, elements.interaction, elements.library, elements.detail]) chatObserver.observe(panel);
    if (!state.session) {
      state.session = { id: crypto.randomUUID(), title: '', createdAt: new Date().toISOString(), messages: [], events: [], draft: '' };
      state.panel = 'chat';
    }
    renderList(); renderPanel();
    const click = async (event) => {
      const mode = event.target.closest('[data-studio-mode]');
      if (mode && !busy && state.session) {
        state.session.mode = mode.dataset.studioMode;
        syncComposer(mode.closest('.studio-composer')); return;
      }
      const groupSummary = event.target.closest('[data-tool-group]>summary');
      if (groupSummary) {
        event.preventDefault(); const group = groupSummary.parentElement, expanded = !group.open;
        if (groupSummary.getAttribute('aria-busy') === 'true') return;
        const tool = state.session?.events.find((entry) => entry.id === group.dataset.toolGroup);
        if (tool) tool.expanded = expanded;
        elements.ui.animateLayout([group], () => { group.open = expanded; groupSummary.setAttribute('aria-expanded', String(expanded)); }); return;
      }
      const suggestion = event.target.closest('[data-suggestion]');
      if (suggestion && !busy) { state.session.draft = suggestion.dataset.suggestion; elements.detail.querySelector('textarea').value = state.session.draft; resizeComposer(); elements.detail.querySelector('textarea').focus(); return; }
      const sessionDeletion = event.target.closest('[data-delete-session]');
      if (sessionDeletion && !busy) {
        const id = sessionDeletion.dataset.deleteSession;
        state.sessions = state.sessions.filter((session) => session.id !== id);
        if (state.session?.id === id) state.session = { id: crypto.randomUUID(), title: '', createdAt: new Date().toISOString(), messages: [], events: [], draft: '' };
        renderPanel(); return;
      }
      const play = event.target.closest('[data-play-motion]'); if (play) { playMotion(play.dataset.playMotion); return; }
      if (event.target.closest('.demo-toggle')) { playMotion(state.selected); return; }
      const deletion = event.target.closest('[data-delete-motion]');
      if (deletion && !busy) {
        const id = deletion.dataset.deleteMotion;
        if (state.actions.find((a) => a.id === id)?.readonly) return;
        state.actions = state.actions.filter((a) => a.id !== id); state.drafts.delete(id);
        if (state.selected === id) { runtime.send('pause'); state.selected = null; state.panel = 'none'; }
        renderList(); renderPanel(); return;
      }
      const motion = event.target.closest('[data-motion]'); if (motion) { openAction(motion.dataset.motion); return; }
      const history = event.target.closest('[data-session]'); if (history && !busy) { state.session = state.sessions.find((s) => s.id === history.dataset.session); state.panel = 'chat'; renderPanel(); return; }
      const action = event.target.closest('[data-studio]')?.dataset.studio;
      if (!action) return;
      if (action === 'new') openNew();
      else if (action === 'new-session') openNew(true);
      else if ((action === 'settings' || action === 'history') && !busy) { state.panel = action; renderPanel(); if (action === 'settings' && config.apiKey) void refreshModels(); }
      else if (action === 'back') { readConfig(); state.panel = state.session ? 'chat' : 'none'; renderPanel(); }
      else if (action === 'stop') stop();
      else if (action === 'regenerate') await compileAction();
      else if (action === 'fold-tool') { const id = event.target.closest('[data-tool-source]').dataset.toolSource; const preview = previews.find((p) => p.event.id === id); if (preview) { preview.event.folded = !(preview.event.folded ?? true); preview.fold(); } }
      else if (action === 'fold') { const draft = state.drafts.get(state.selected) || {}; state.drafts.set(state.selected, { ...draft, folded: !(draft.folded ?? true) }); fold(); }
      else if (action === 'export') await exportActions();
      else if (action === 'import' && !busy) elements.library.querySelector('.studio-import').click();
      else if (action === 'test-api' && !busy && !apiTesting) {
        readConfig(); if (!config.apiKey || !config.model) { apiStatus = '请填写 API Key 并选择模型'; renderPanel(); return; }
        modelRequest?.abort(); const request = modelRequest = new AbortController(); apiTesting = true; apiFetching = false; apiVerified = false; apiStatus = ''; renderPanel();
        try { await testModel({ ...config }, request.signal); apiVerified = true; } catch (error) { if (error.name !== 'AbortError') apiStatus = error.message; }
        finally { apiTesting = false; }
        if (!disposed && state.panel === 'settings') renderPanel();
      }
    };
    elements.library.onclick = elements.detail.onclick = click;
    elements.detail.onsubmit = (event) => { event.preventDefault(); if (state.panel === 'settings') { readConfig(); state.panel = state.session ? 'chat' : 'none'; renderPanel(); } else void sendMessage(); };
    elements.detail.oninput = ({ target }) => {
      if (target.matches('textarea') && state.session) { state.session.draft = target.value; resizeComposer(); }
      else if (target.matches('.demo-seek') && playbackAvailable()) {
        const action = selected(), track = trackFor(action), time = Number(target.value);
        const positions = playback.track === track ? undefined : action.positions;
        playback = { track, time, playing: false };
        runtime.send('seek', { track, positions, loop: action.loop, time }); updatePlayback();
      }
      else if (target.matches('[name="baseUrl"],[name="apiKey"]')) { readConfig(); apiVerified = false; modelRequest?.abort(); updateAPIStatus(); clearTimeout(modelTimer); modelTimer = setTimeout(refreshModels, 650); }
      else if (target.matches('[name="model"]')) { readConfig(); apiVerified = false; updateAPIStatus(); }
    };
    elements.detail.onkeydown = (event) => { if (event.target.matches('textarea') && event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void sendMessage(); } };
    elements.library.onchange = async ({ target }) => {
      if (!target.matches('.studio-import') || !target.files[0]) return;
      const file = target.files[0]; target.value = '';
      if (file.size > 16 * 1024 * 1024) { onError('动作包最大 16 MB'); return; }
      setBusy(true);
      try {
        const records = await runtime.call('import', Array.from(new Uint8Array(await file.arrayBuffer())));
        if (disposed) return;
        for (const record of records) {
          const source = record.mode === 'direct' ? formatDirect(JSON.parse(record.source)) : record.source;
          const action = commitMotion({ source, result: record, name: uniqueName(record.metadata.name) }); state.selected = action.id;
        }
        state.panel = 'action';
      } catch (error) { if (!disposed) onError(error.message); } finally { if (!disposed) setBusy(false); }
    };
  }
  return { ready, mount, attach(model) { visual = model; if (latestFrame) visual.update(latestFrame); }, resetScene() { runtime.send('reset'); }, dispose({ preserveUI = false } = {}) {
    disposed = true; controller?.abort(); modelRequest?.abort(); clearTimeout(modelTimer); runtime.dispose();
    chatObserver?.disconnect();
    elements?.detail.parentElement?.removeEventListener('scroll', updateComposerOverlap);
    const release = () => { destroyEditor(); if (elements) { elements.library.remove(); elements.detail.hidden = false; elements.detail.onclick = elements.detail.oninput = elements.detail.onsubmit = elements.detail.onkeydown = null; } };
    if (preserveUI) return release; release();
  } };
}
