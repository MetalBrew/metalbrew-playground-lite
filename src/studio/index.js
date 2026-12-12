import { msg } from '../language.js';
import { createMotionStream } from '../sim2real/motion.js';
import '../notebook/style.css';
import { motion } from '../lite-motion.js';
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
import Cycle from '@icon-park/svg/es/icons/PlayCycle';
import List from '@icon-park/svg/es/icons/ListNumbers';
import Next from '@icon-park/svg/es/icons/Next';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Delete from '@icon-park/svg/es/icons/Delete';
import Key from '@icon-park/svg/es/icons/Key';
import Info from '@icon-park/svg/es/icons/Info';
import History from '@icon-park/svg/es/icons/History';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Down from '@icon-park/svg/es/icons/Down';
import { isDemoPIN, redeemDemoAPI } from '../demo-config.js';
import { updateScrollEdges } from '../ui.js';
import { randomUUID } from '../uuid.js';
import { button, composer, escape, glyph, heading, insertStudioLibrary, markdown, mountStudioPanels, pageHeading, sendButton } from './panels.js';
import { enterStudioPanel, observeStudioSidebar, revealStudioPanel } from './sidebar.js';
import { playbackControls, playbackTime, updatePlaybackButton } from '../playback-controls.js';
import { createPythonEditor, codeFoldButton, updateCodeFold } from '../python/editor.js';
import { createStudioRuntime } from './runtime.js';
import { studioState as state, commitMotion, uniqueName } from './store.js';
import { loadAPI } from './api.js';
import { createModelSettings } from './api-settings.js';
import { createHarness } from './harness.js';
import { formatDirect } from './direct.js';
import { toggleField } from '../toggle-field.js';
import { createSpeechRuntime } from './speech-runtime.js';
import { createExampleSpeechLoader } from './speech-examples.js';
import { createSpeechPlayback, speechCard, updateSpeechCards } from './speech-playback.js';

function rich(text) {
  const template = document.createElement('template'); template.innerHTML = markdown.parse(text || '');
  for (const link of template.content.querySelectorAll('a')) {
    if (!/^https?:\/\//i.test(link.getAttribute('href') || '')) link.removeAttribute('href');
    link.target = '_blank'; link.rel = 'noopener noreferrer';
  }
  for (const image of template.content.querySelectorAll('img')) image.replaceWith(document.createTextNode(image.alt));
  return template.innerHTML;
}
const toolNames = { list_files: msg.studio.inspect, read_file: msg.studio.read, measure_pose: msg.studio.measure, synthesize_speech: msg.studio.speech, write_file: msg.studio.create, copy_file: msg.studio.copy, run_python: msg.studio.run, deliver_motion: msg.studio.done, deliver_direct_motion: msg.studio.validate, write_direct_frames: msg.studio.write, read_direct_track: msg.studio.readTrack, edit_direct_motion: msg.studio.editTrack };
const toolIcons = { write_file: Code, copy_file: Code, run_python: Terminal, deliver_motion: Check, deliver_direct_motion: Database, write_direct_frames: Code };
function toolStatus(call, symbol = toolIcons[call.name] || Code) {
  const label = call.delivered ? msg.studio.done : toolNames[call.name] || call.name, running = call.state === 'running';
  return `${glyph(running ? Refresh : call.delivered ? Check : symbol, 14)}<span class="studio-tool-label">${escape(label)}</span>`;
}
function toolResultHTML({ name, result, delivered }) {
  if (!result || delivered || result.passed === true || (name === 'read_file' && result.path?.endsWith('/motion.npz'))) return '';
  const details = result.passed === false ? result.errors : result;
  return `<pre>${escape(JSON.stringify(details, null, 2))}</pre>`;
}
const modes = [
  ['script', msg.studio.script, msg.studio.scriptHint],
  ['direct', msg.studio.direct, msg.studio.directHint],
];
const motionBadges = (mode, version, speech) => `<span class="studio-badges"><span class="studio-badge">${version}</span>${mode === 'direct' ? `<span class="studio-badge studio-direct-badge">${msg.studio.direct}</span>` : ''}${speech ? `<span class="studio-badge studio-speech-badge">${msg.studio.dialogue}</span>` : ''}</span>`;
const trackFor = (action) => `${action.id}:${action.metadata.version}`;

export function createStudio({ page, environment, stage, generation, resource, progress, onError }) {
  let elements, visual, latestFrame, robot, simulation, disposed = false, busy = false, controller, editor, observer, sidebarLayout;
  let previews = [], visiblePanel, chatSession, revealPanel = false, renderVersion = 0;
  const chatItems = new Map(), actionRows = new Map(), loopOverrides = new WeakMap();
  const inPlaylist = () => state.panel === 'playlist';
  const loopEnabled = (clip) => !inPlaylist() && (loopOverrides.get(clip) ?? clip.loop);
  let sequence = 0, queueIndex = 0, previousPanel = 'chat';
  const currentMotion = () => inPlaylist() ? state.actions.find((clip) => clip.id === state.playlist[queueIndex]) : selected();
  const apiSettings = createModelSettings({ submit: `<button type="submit" class="primary">${msg.common.save}</button>` });
  let playback = { time: 0, playing: false }, motionEpoch = 0, compileError = '', validation = null, streaming = '', compilingAction = false;
  const exampleSpeech = createExampleSpeechLoader(environment.scene, (file) => resource({ type: 'download', id: generation, ...file }));
  const speech = createSpeechRuntime((file) => { if (!disposed) resource({ id: generation, ...file }); });
  const audio = createSpeechPlayback(onError);
  const speechReady = speech.preload().then(() => { if (!disposed) progress('speech', 'done'); });
  const runtime = createStudioRuntime(environment, generation, { message(data) {
    if (disposed) return;
    if (data.type === 'download') resource(data);
    else if (data.type === 'progress') progress(data.step, data.status);
    else if (data.type === 'snapshot') {
      latestFrame = data;
      if (visual) { visual.update(data); stage.update(); elements?.ui.observeSimulation(data.status); }
    }
    else if (data.type === 'motion') {
      if (motionStream.tracking && data.epoch === motionEpoch) {
        motionStream.send({ positions: data.positions, playing: data.playing, sampledAt: data.sampledAt - performance.timeOrigin });
      }
    }
    else if (data.type === 'loaded') {
      robot = data.robot; simulation = data.simulation; elements?.ui.configureSimulation(data.simulation);
      if (motionStream.tracking) motionStream.reset(); else updatePlayback();
    }
    else if (data.type === 'playback' && !motionStream.returning) {
      playback = data; syncAudio(); updatePlayback();
      if (data.finished && inPlaylist() && data.sequence === sequence && playbackAvailable()) advancePlaylist();
    }
    else if (data.type === 'playback-error') onError(data.message);
    else if (data.type === 'validation-progress') { const node = elements?.detail.querySelector('.studio-progress'); if (node) node.textContent = msg.studio.validating(data.time.toFixed(1), data.duration.toFixed(1)); }
  }, error: (error) => { if (!disposed) onError(error.message); } });
  const harness = createHarness({ robot: () => robot, skills: page.skills, robotGuide: page.robotGuide, examples: page.examples, actions: () => state.actions, measure: (poses) => runtime.call('measure_pose', poses), async compile(source, mode) {
    const task = runtime.call('compile', { source, mode }); updatePlayback();
    try { return await task; } finally { updatePlayback(); }
  }, synthesize: speech.synthesize, deliver(input) { const action = commitMotion(input); renderList(); return action; } });
  const examplesReady = runtime.ready.then(async (data) => {
    robot = data.robot;
    if (!state.initialized) {
      const compiled = [];
      for (const example of page.examples) {
        const prepared = data.examples?.find((entry) => entry.id === example.id && entry.source === example.source && (entry.mode ?? 'script') === (example.mode ?? 'script'));
        const result = prepared?.result || await runtime.call('compile', { source: example.source, mode: example.mode });
        if (!result.report.passed) throw new Error(msg.studio.exampleFailed(example.name, JSON.stringify(result.report.errors)));
        const dialogue = await exampleSpeech.load(example, speech.synthesize);
        compiled.push({ example, result, dialogue });
        progress('examples', compiled.length / page.examples.length);
      }
      if (disposed) throw new DOMException(msg.loading.changed, 'AbortError');
      for (const { example, result, dialogue } of compiled.reverse()) {
        const action = commitMotion({ source: example.source, result, name: example.name, speech: dialogue });
        action.id = example.id; action.metadata.id = example.id; action.readonly = true;
      }
      state.initialized = true;
    }
    progress('examples', 'done');
    return data;
  });
  const ready = Promise.all([examplesReady, speechReady]).then(([data]) => data);

  const selected = () => state.actions.find((a) => a.id === state.selected);
  const playbackAvailable = () => !!robot && !motionStream.returning && runtime.available && (!busy || !!controller);
  const motionStream = createMotionStream({
    prepare: () => ({ joints: robot.joint_names, home: robot.home }),
    current: () => latestFrame?.jointPositions,
    pause() {
      motionEpoch++;
      runtime.send('motion-disconnect');
      stopPlayback();
      playback = { time: 0, playing: false };
      syncAudio(); updatePlayback();
    },
    preview(positions) { runtime.send('home-pose', { positions }); },
    activate(real) {
      visual?.setEnvironmentGhosted(real);
      runtime.send('reset', { motionEpoch: real ? ++motionEpoch : 0 });
      updatePlayback();
    },
    disconnect(returning) {
      motionEpoch++;
      visual?.setEnvironmentGhosted(false);
      runtime.send('motion-disconnect');
      if (returning) runtime.send('reset');
      updatePlayback();
    },
  });
  function destroyEditor() { observer?.disconnect(); observer = null; editor?.destroy(); editor = null; for (const preview of previews) preview.editor.destroy(); previews = []; }
  function fold() {
    const row = elements?.detail.querySelector('.notebook-cell');
    if (row && editor) updateCodeFold(row, editor, state.drafts.get(state.selected)?.folded ?? true, '[data-studio="fold"]', 9);
  }
  function stop() { controller?.abort(); runtime.cancel(); }
  function setBusy(value) {
    busy = value;
    syncComposer(elements?.detail.querySelector('.studio-composer'));
    renderList(); renderPanel();
  }
  function syncComposer(composer) {
    if (!composer) return;
    const input = composer.querySelector('textarea'), mode = state.session?.mode || 'script';
    if (input.value !== (state.session?.draft || '')) input.value = state.session?.draft || '';
    input.disabled = busy;
    const send = composer.querySelector('.studio-send');
    if (send.classList.contains('studio-stop') !== busy) send.outerHTML = sendButton(busy);
    const dialogue = composer.querySelector('[name="speech"]');
    dialogue.checked = state.session?.speech !== false;
    dialogue.disabled = busy;
    for (const toggle of composer.querySelectorAll('[data-studio-mode]')) {
      toggle.disabled = busy;
      toggle.setAttribute('aria-pressed', String(toggle.dataset.studioMode === mode));
    }
  }
  function renderList() {
    if (!elements) return;
    const list = elements.library.querySelector('.studio-actions');
    const offsets = new Map([...actionRows].map(([id, row]) => [id, row.offsetTop]));
    const rows = state.actions.map((action) => {
      const row = actionRows.get(action.id) || document.createElement('div');
      const order = state.playlist.indexOf(action.id);
      const active = inPlaylist() ? order >= 0 : state.panel === 'action' && state.selected === action.id;
      const number = inPlaylist() ? `<span class="studio-playlist-index">${order < 0 ? '' : order + 1}</span>` : '';
      row.className = 'studio-action-row';
      const content = `<button type="button" data-motion="${escape(action.id)}" class="catalog-item studio-action">${number}<span class="catalog-label">${escape(action.metadata.name)}</span>${motionBadges(action.metadata.mode, action.readonly ? msg.studio.example : `v${action.metadata.version}`, action.metadata.speech)}</button>${!inPlaylist() && !action.readonly ? `<button type="button" data-delete-motion="${escape(action.id)}" class="studio-icon studio-danger" title="${msg.common.delete(escape(action.metadata.name))}" aria-label="${msg.common.delete(escape(action.metadata.name))}" ${busy ? 'disabled' : ''}>${glyph(Delete, 15)}</button>` : ''}`;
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
    sidebarLayout.updateLibraryMask();
    const create = elements.library.querySelector('[data-studio="new"]'), active = ['chat', 'settings', 'history'].includes(state.panel);
    create.classList.toggle('active', active); create.setAttribute('aria-pressed', String(active));
    if (!motion.reduced()) {
      for (const [id, row] of actionRows) {
        const top = offsets.get(id);
        if (top !== undefined && top === row.offsetTop) continue;
        row.animate([{ opacity: top === undefined ? 0 : 1, translate: `0 ${top === undefined ? 6 : top - row.offsetTop}px` }, { opacity: 1, translate: '0 0' }], motion.panel);
      }
    }
    const playlist = elements.library.querySelector('[data-studio="playlist"]');
    playlist.setAttribute('aria-pressed', String(inPlaylist()));
    playlist.disabled = busy;
    elements.library.querySelector('[data-studio="import"]').disabled = busy || inPlaylist();
  }
  function motionTitle(action, version = action.metadata.version, mode = action.metadata.mode) {
    return `<div class="studio-motion-info"><span class="studio-motion-label">${msg.studio.motionLabel(glyph(Motion, 15))}</span><h2>${escape(action.metadata.name)} ${motionBadges(mode, action.readonly ? msg.studio.example : `v${version}`, action.metadata.speech)}</h2><small>${msg.studio.duration(Number(action.report.metrics.duration.toFixed(1)), action.report.metrics.frames)}</small></div>`;
  }
  function reportHTML(report) {
    if (!report || report.passed) return '';
    return `<details class="studio-validation" open><summary class="error">${msg.studio.issues(report.errors.length)}<span>${msg.studio.location}</span></summary><pre>${escape(JSON.stringify(report.errors, null, 2))}</pre></details>`;
  }
  function renderAction() {
    const action = selected();
    if (!action) { state.panel = 'none'; return renderPanel(); }
    const draft = state.drafts.get(action.id), stale = draft?.version && draft.version !== action.metadata.version, duration = action.report.metrics.duration;
    const direct = action.metadata.mode === 'direct', language = direct ? 'JSON' : 'Python';
    elements.detail.innerHTML = `<header class="studio-motion-heading">${motionTitle(action)}</header><div class="studio-body">${playbackControls(duration, msg.studio.motion, { step: 0.01, disabled: !playbackAvailable() })}<div class="studio-source-heading"><strong>${direct ? msg.studio.jointData : msg.studio.source}</strong><span>${stale ? msg.studio.changed : ''}</span></div><section class="notebook-cell"><header><span class="cell-heading">${codeFoldButton(false, 'data-studio="fold"', 'studio-action-source')}${language}</span><div>${!action.readonly ? button('regenerate', msg.studio.regenerate, null, 'cell-action studio-regenerate', busy) : ''}</div></header><div class="cell-source" id="studio-action-source"><div class="cell-editor"></div>${codeFoldButton(true, 'data-studio="fold"', 'studio-action-source')}</div></section><p class="studio-progress" role="status">${compilingAction ? msg.studio.compiling : ''}</p>${compileError ? `<pre class="studio-error">${escape(compileError)}</pre>` : ''}${reportHTML(validation || action.report)}<div class="studio-action-tools">${button('export', msg.studio.export, null, '', busy)}</div></div>`;
    elements.detail.querySelector('.demo-toggle').insertAdjacentHTML('afterend', button('loop', msg.studio.loop, Cycle, 'studio-icon studio-loop'));
    if (action.metadata.speech) elements.detail.querySelector('.demo-controls').insertAdjacentHTML('afterend', speechCard(action, trackFor(action)));
    editor = createPythonEditor({ parent: elements.detail.querySelector('.cell-editor'), source: draft?.source ?? action.source, readonly: action.readonly || busy, language, label: msg.studio.sourceLabel(action.metadata.name, language), change(value) { state.drafts.set(action.id, { ...state.drafts.get(action.id), source: value, version: state.drafts.get(action.id)?.version ?? action.metadata.version }); }, measure: fold });
    const row = elements.detail.querySelector('.notebook-cell'); row.classList.add('is-measuring');
    observer = new ResizeObserver(fold); observer.observe(editor.dom); fold(); updatePlayback();
    requestAnimationFrame(() => requestAnimationFrame(() => row.classList.remove('is-measuring')));
  }
  function renderPlaylist() {
    const clip = currentMotion();
    const queue = state.playlist.map((id, index) => {
      const action = state.actions.find((item) => item.id === id);
      return `<button type="button" data-queue-index="${index}" aria-current="${index === queueIndex}"><b>${index + 1}</b>${escape(action.metadata.name)}</button>`;
    }).join('');
    const controls = clip ? playbackControls(clip.report.metrics.duration, msg.studio.playlist, { step: 0.01 }) +
      `<div class="studio-queue-title"><span>${msg.studio.playlistCount(queueIndex + 1, state.playlist.length)}</span>${button('clear-list', msg.studio.clearPlaylist)}</div><div class="studio-queue">${queue}</div>` : '';
    elements.detail.innerHTML = pageHeading(msg.studio.playlist, msg.studio.exitPlaylist) +
      `<div class="studio-body"><p class="studio-playlist-hint">${msg.studio.playlistHint}</p>${controls}</div>`;
    if (!clip) return;
    elements.detail.querySelector('.demo-toggle').insertAdjacentHTML('afterend', button('next', msg.studio.nextMotion, Next, 'studio-icon studio-next'));
    if (clip.metadata.speech) elements.detail.querySelector('.demo-controls').insertAdjacentHTML('afterend', speechCard(clip, trackFor(clip)));
    const active = elements.detail.querySelector('.studio-queue [aria-current=true]');
    active.parentElement.scrollTop = active.offsetTop;
    updatePlayback();
  }
  function togglePlaylist() {
    stopPlayback();
    if (inPlaylist()) state.panel = previousPanel;
    else {
      previousPanel = state.panel;
      if (previousPanel === 'settings') apiSettings.save();
      state.panel = 'playlist';
    }
    renderList(); renderPanel();
  }
  function editPlaylist(id) {
    const index = state.playlist.indexOf(id);
    if (index < 0) state.playlist.push(id);
    else {
      if (index === queueIndex) stopPlayback();
      state.playlist.splice(index, 1);
      if (index < queueIndex) queueIndex--;
      if (queueIndex >= state.playlist.length) queueIndex = 0;
    }
    renderList(); renderPlaylist();
    actionRows.get(id)?.firstElementChild.focus({ preventScroll: true });
  }
  function advancePlaylist(index = (queueIndex + 1) % state.playlist.length) {
    if (!playbackAvailable() || !state.playlist.length) return;
    queueIndex = index;
    renderPlaylist();
    playMotion(state.playlist[queueIndex], true);
  }
  function stopPlayback() {
    sequence++;
    runtime.send('pause');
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
    const navigation = button('history', msg.studio.chats, History, 'studio-tab studio-history-tab', busy) + button('settings', msg.common.settings, Key, 'studio-tab', busy) + (events.length ? button('new-session', msg.studio.newChat, Plus, 'studio-tab studio-new-session', busy) : '');
    elements.detail.innerHTML = (events.length ? heading(msg.studio.generate, navigation) : `<header class="studio-heading studio-welcome-heading"><div class="studio-heading-actions">${navigation}</div></header>`) + `<div class="studio-chat${events.length ? '' : ' is-empty'}"><div class="studio-messages" aria-live="polite">${events.length ? items.map((event) => {
      if (event.type === 'user') return `<article class="studio-message user" data-chat-item="${event.key}"><div>${escape(event.text)}</div></article>`;
      if (event.type === 'assistant') return `<article class="studio-message assistant" data-chat-item="${event.key}"><div class="notebook-markdown">${rich(event.text)}</div></article>`;
      if (event.type === 'delivery') {
        const action = state.actions.find((a) => a.id === event.id);
        return `<section class="studio-delivery" data-chat-item="${event.key}">${action ? motionTitle(action, event.version, event.mode) : `<div class="studio-motion-info"><span class="studio-motion-label">${msg.studio.motionLabel(glyph(Motion, 15))}</span><h2>${escape(event.name)} ${motionBadges(event.mode, `v${event.version}`)}</h2><small>${msg.studio.deleted}</small></div>`}<div class="studio-delivery-controls"><button type="button" data-motion="${escape(event.id)}" class="studio-icon studio-details" aria-label="${msg.studio.details}" title="${msg.studio.details}" ${action ? '' : 'disabled'}>${glyph(Menu, 22)}</button><button type="button" data-play-motion="${escape(event.id)}" class="studio-play primary" aria-label="${msg.studio.play}" title="${msg.studio.play}" ${!action || !playbackAvailable() ? 'disabled' : ''}>${glyph(Play, 22)}</button></div>${action ? speechCard(action, trackFor(action), true) : ''}</section>`;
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
      const status = active ? { name: msg.studio.thinking, state: 'running' } : completed || current;
      const generation = calls.findLast((call) => ['run_python', 'deliver_direct_motion'].includes(call.name));
      const generating = active && generation?.state === 'running', compiled = generation?.state === 'done';
      const sourceId = source ? `studio-chat-source-${escape(source.id)}` : '';
      return `<div class="studio-tool-event" data-chat-item="${escape(event.key)}" data-progress="${escape(current.id)}-${current.state}-${active}" data-tool-count="${!active && count > 1 ? count : 0}"><details data-tool-group="${escape(event.key)}" class="studio-tool ${status.state}${!active && completed ? ' studio-completion' : ''}" ${expanded ? 'open' : ''}><summary aria-expanded="${expanded}" aria-busy="${active}">${toolStatus(status)}${!active && count > 1 ? `<span class="studio-tool-count" aria-label="${msg.studio.calls(count)}">${count}</span>` : ''}${glyph(Down, 12)}</summary><div class="studio-tool-calls">${groups.map((group) => {
        const call = group.at(-1);
        return `<details class="studio-tool-call ${call.state}" data-call-group="${escape(group[0].id)}" data-tool-count="${group.length > 1 ? group.length : 0}"><summary aria-busy="${call.state === 'running'}">${toolStatus(call)}${call.rows !== undefined ? `<span class="studio-tool-rows" data-frame-progress="${escape(call.id)}">${msg.studio.lines(call.rows)}</span>` : ''}${group.length > 1 ? `<span class="studio-tool-count" aria-label="${msg.studio.calls(group.length)}">${group.length}</span>` : ''}</summary>${group.map(toolResultHTML).join('')}</details>`;
      }).join('')}</div></details>${source ? `<section class="notebook-cell studio-tool-source" data-chat-asset="source-${escape(source.id)}" data-tool-source="${escape(source.id)}"><header><span class="cell-heading">${codeFoldButton(false, 'data-studio="fold-tool"', sourceId)}Python</span></header><div class="cell-source" id="${sourceId}"><div class="cell-editor"></div>${codeFoldButton(true, 'data-studio="fold-tool"', sourceId)}</div></section>` : ''}${generating || compiled ? `<div class="studio-tool studio-generated ${generating ? 'running' : 'done'}" data-chat-asset="generation-${escape(event.key)}" data-progress="${generating ? 'running' : 'done'}" role="status"><div class="studio-status-row">${toolStatus({ name: generating ? msg.studio.generating : msg.studio.generated, state: generating ? 'running' : 'done' }, Database)}</div></div>` : ''}</div>`;
    }).join('') : `<div class="studio-welcome"><h2>${msg.studio.promptFirst}<br>${msg.studio.promptSecond}</h2><div class="studio-suggestions">${[msg.studio.wave, msg.studio.stretch, msg.studio.bow].map((text) => `<button type="button" data-suggestion="${escape(text)}"><span>${text}</span>${glyph(Right, 18)}</button>`).join('')}</div></div>`}<div class="studio-stream notebook-markdown">${escape(streaming)}</div></div><form class="studio-composer"><div class="studio-compose-surface"><div class="studio-modes" role="group" aria-label="${msg.studio.mode}">${modes.map(([mode, label, description]) => `<button type="button" data-studio-mode="${mode}" data-feature-title="${label}" data-feature-tooltip="${description}" aria-pressed="false">${label}${glyph(Info, 13)}</button>`).join('')}${toggleField('speech', msg.studio.dialogue, { checked: true })}</div><div class="studio-compose-row"><textarea rows="1" aria-label="${msg.studio.description}" placeholder="${msg.common.prompt}">${escape(session?.draft || '')}</textarea>${sendButton(busy)}</div></div></form></div>`;
    if (busy && !activeTools) {
      const thinking = document.createElement('div');
      thinking.className = 'studio-tool studio-thinking running'; thinking.dataset.chatItem = 'thinking'; thinking.setAttribute('role', 'status');
      thinking.innerHTML = `<div class="studio-status-row" aria-busy="true">${toolStatus({ name: msg.studio.thinking, state: 'running' })}</div>`;
      elements.detail.querySelector('.studio-stream').before(thinking);
    }
    for (const group of elements.detail.querySelectorAll('[data-tool-group]')) {
      const previous = toolHeights.get(group.dataset.toolGroup);
      if (previous && previous.open !== group.open && !motion.reduced()) group.animate([{ height: `${previous.height}px` }, { height: `${group.getBoundingClientRect().height}px` }], motion.panel);
    }
    for (const row of elements.detail.querySelectorAll('[data-tool-source]')) {
      const event = events.find((e) => e.id === row.dataset.toolSource);
      const foldPreview = () => {
        const messages = row.closest('.studio-messages'), pinned = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 32;
        updateCodeFold(row, preview, event.folded ?? true, '[data-studio="fold-tool"]');
        if (pinned) messages.scrollTop = messages.scrollHeight;
      };
      const preview = createPythonEditor({ parent: row.querySelector('.cell-editor'), source: event.source, readonly: true, label: msg.studio.code, measure: () => requestAnimationFrame(foldPreview) });
      previews.push({ editor: preview, event, fold: foldPreview }); foldPreview();
    }
    if (previousComposer) elements.detail.querySelector('.studio-composer').replaceWith(previousComposer);
    syncComposer(elements.detail.querySelector('.studio-composer'));
    sidebarLayout.resizeComposer(); updatePlayback();
    const now = performance.now();
    for (const item of elements.detail.querySelectorAll('[data-chat-item],[data-call-group],[data-chat-asset]')) {
      const key = item.dataset.chatItem ? `chat-${item.dataset.chatItem}` : item.dataset.callGroup ? `call-${item.dataset.callGroup}` : item.dataset.chatAsset;
      const previous = chatItems.get(key), signature = item.dataset.progress || 'message';
      const count = item.dataset.toolCount, entered = previous?.signature === signature ? previous.entered : now;
      if (!motion.reduced()) {
        const badge = item.querySelector(':scope>summary>.studio-tool-count,:scope>.studio-tool>summary>.studio-tool-count');
        if (badge && previous?.count !== count) badge.animate([{ maxWidth: '0px', opacity: 0, scale: '.8' }, { maxWidth: '32px', opacity: 1, scale: '1' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
      if (now - entered < motion.panel.duration && !motion.reduced()) {
        const target = item.querySelector(':scope > details > summary') || item;
        target.animate([{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }], { ...motion.panel, delay: entered - now });
      }
      chatItems.set(key, { signature, count, entered });
    }
    const messages = elements.detail.querySelector('.studio-messages'); if (events.length) messages.scrollTop = messages.scrollHeight;
  }
  function renderSettings() {
    elements.detail.innerHTML = pageHeading(msg.common.settings) + '<form class="studio-body studio-settings"></form>';
    elements.detail.lastElementChild.append(apiSettings.fields);
    if (visiblePanel !== 'settings') apiSettings.open();
  }
  function renderHistory() {
    elements.detail.innerHTML = pageHeading(msg.studio.chats) + `<div class="studio-body studio-history scroll-edge-fade">${state.sessions.length ? state.sessions.map((session) => `<div class="studio-history-row"><button type="button" data-session="${session.id}" ${busy ? 'disabled' : ''}><strong>${escape(session.title)}</strong><small>${new Date(session.createdAt).toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' })}</small></button><button type="button" data-delete-session="${session.id}" class="studio-icon studio-danger" title="${msg.studio.deleteChat}" aria-label="${msg.studio.deleteNamed(escape(session.title))}" ${busy ? 'disabled' : ''}>${glyph(Delete, 15)}</button></div>`).join('') : `<div class="studio-empty-history">${glyph(Box, 54)}<p>${msg.studio.empty}</p></div>`}</div>`;
    const list = elements.detail.querySelector('.studio-history');
    list.onscroll = () => updateScrollEdges(list);
    updateScrollEdges(list);
  }
  function renderPanel() {
    if (!elements || disposed) return;
    const changed = visiblePanel !== state.panel || (state.panel === 'chat' && chatSession !== state.session?.id), version = ++renderVersion;
    if (changed) revealPanel = true;
    const messages = elements.detail.querySelector('.studio-messages');
    const starting = state.panel === 'chat' && messages?.querySelector('.studio-welcome') && state.session?.events.length;
    const update = () => {
      destroyEditor();
      elements.detail.classList.toggle('is-agent', state.panel === 'chat');
      elements.detail.classList.toggle('is-empty-chat', state.panel === 'chat' && !state.session?.events.length);
      elements.detail.classList.toggle('is-history', state.panel === 'history');
      elements.detail.hidden = !['action', 'chat', 'settings', 'history', 'playlist'].includes(state.panel);
      if (state.panel === 'action') renderAction();
      else if (inPlaylist()) renderPlaylist();
      else if (state.panel === 'chat') renderChat();
      else if (state.panel === 'settings') renderSettings();
      else if (state.panel === 'history') renderHistory();
      else elements.detail.innerHTML = '';
    };
    if (changed || starting || state.panel === 'action') elements.ui.animateLayout([elements.detail], update);
    else update();
    if ((changed || starting) && !elements.detail.hidden) {
      enterStudioPanel(starting ? [elements.detail.querySelector('.studio-messages')] : elements.detail.children);
    }
    visiblePanel = state.panel;
    if (revealPanel && !elements.detail.hidden) {
      const panel = state.panel;
      void revealStudioPanel(elements.detail, () => {
        if (disposed || version !== renderVersion || state.panel !== panel) return false;
        revealPanel = false; return true;
      });
    }
  }
  function openNew(force = false) {
    if ((force && busy) || (!force && state.panel === 'chat')) return;
    stopPlayback();
    if (force || !state.session) state.session = { id: randomUUID(), title: '', createdAt: new Date().toISOString(), messages: [], events: [], draft: '' };
    state.panel = 'chat'; renderList(); renderPanel(); elements?.detail.querySelector('textarea')?.focus({ preventScroll: true });
  }
  function openAction(id) {
    const draft = state.drafts.get(id), action = state.actions.find((a) => a.id === id);
    if (draft?.version && draft.version !== action?.metadata.version) state.drafts.delete(id);
    stopPlayback(); state.selected = id; state.panel = 'action'; compileError = ''; validation = null; renderList(); renderPanel();
  }
  const matchesPlayback = (clip) => clip && playback.track === trackFor(clip) && !!playback.playlist === inPlaylist();
  function syncAudio() {
    const action = state.actions.find((clip) => playback.track === trackFor(clip));
    audio.sync(playback, action);
  }
  function updatePlayback() {
    if (!elements) return;
    updateSpeechCards(elements.detail, !!playback.playlist === inPlaylist() ? playback.track : null, audio.time(playback), playback.advancing);
    const available = playbackAvailable();
    for (const control of elements.detail.querySelectorAll('[data-play-motion],.demo-toggle')) {
      const action = control.dataset.playMotion ? state.actions.find((clip) => clip.id === control.dataset.playMotion) : currentMotion();
      const matches = matchesPlayback(action);
      const playing = matches && playback.playing, ended = matches && !playing && playback.time >= action.report.metrics.duration;
      control.disabled = !action || !available;
      updatePlaybackButton(control, inPlaylist() ? msg.studio.playlist : msg.studio.motion, playing, ended);
    }
    if (state.panel !== 'action' && !inPlaylist()) return;
    const action = currentMotion(), time = matchesPlayback(action) ? playback.time : 0;
    const loop = elements.detail.querySelector('[data-studio="loop"]');
    if (loop && action) {
      const pressed = String(loopEnabled(action));
      if (loop.getAttribute('aria-pressed') !== pressed) loop.setAttribute('aria-pressed', pressed);
      loop.disabled = !available;
    }
    const range = elements.detail.querySelector('.demo-seek');
    if (range) { range.disabled = !available; if (!range.matches(':active')) range.value = time; }
    const label = elements.detail.querySelector('.demo-time'); if (label) label.textContent = playbackTime(time);
  }
  function playMotion(id, restart = false) {
    const clip = state.actions.find((action) => action.id === id); if (!clip || !playbackAvailable()) return;
    const track = trackFor(clip), same = matchesPlayback(clip);
    if (!restart && same && playback.playing) {
      stopPlayback();
    } else {
      const time = !restart && same && playback.time < clip.report.metrics.duration ? playback.time : 0;
      if (!same || time === 0) audio.cue(track, clip.audio, time);
      runtime.send('play', { track, positions: clip.positions, loop: loopEnabled(clip), continuous: clip.loop, playlist: inPlaylist(), time, sequence: ++sequence });
    }
  }
  async function compileAction() {
    const action = selected(); if (!action || busy) return;
    const draft = state.drafts.get(action.id);
    if (draft?.version && draft.version !== action.metadata.version) { compileError = msg.studio.updated; renderPanel(); return; }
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
    const session = state.session;
    if (busy || !session) return;
    const input = session.draft;
    if (isDemoPIN(input)) {
      session.draft = '';
      syncComposer(elements.detail.querySelector('.studio-composer'));
      sidebarLayout.resizeComposer();
      return redeemDemoAPI(input, elements.ui.toast);
    }
    const text = input.trim();
    if (!text) return;
    const config = loadAPI();
    if (!config.apiKey || !config.model) { state.panel = 'settings'; renderPanel(); return; }
    session.draft = '';
    if (!session.messages.length) { session.title = text.slice(0, 36); state.sessions.unshift(session); }
    session.messages.push({ role: 'user', content: text }); session.events.push({ type: 'user', text });
    const responseStart = session.events.length;
    controller = new AbortController(); streaming = ''; setBusy(true);
    try {
      const result = await harness.run({ config: { ...config }, session, mode: session.mode, speech: session.speech !== false, signal: controller.signal, event(event) {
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
              if (counter) counter.textContent = msg.studio.lines(event.rows);
              return;
            }
          }
        }
        else session.events.push(event);
        if (state.panel === 'chat' && state.session === session) renderPanel();
      } });
      if (!result.delivered) {
        const response = session.events.slice(responseStart);
        if (!response.some((event) => event.type === 'assistant') || response.some((event) => event.type === 'tool' && ['write_file', 'copy_file', 'run_python', 'deliver_motion', 'deliver_direct_motion', 'edit_direct_motion', 'synthesize_speech', 'write_direct_frames'].includes(event.name))) session.events.push({ type: 'error', text: msg.studio.undelivered });
      }
    } catch (error) { session.events.push({ type: 'error', text: error.name === 'AbortError' ? msg.studio.stopped : error.message }); }
    finally { streaming = ''; controller = null; if (!disposed) setBusy(false); }
  }
  async function exportActions() {
    const actions = [selected()].filter(Boolean); if (!actions.length || busy) return;
    setBusy(true);
    try {
      const bytes = await runtime.call('export', actions.map((a) => ({ id: a.id, metadata: a.metadata, source: a.source, npz: Array.from(a.npz), audio: a.audio })));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' })), link = document.createElement('a');
      link.href = url; link.download = `${selected().metadata.name}.zip`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { onError(error.message); } finally { if (!disposed) setBusy(false); }
  }
  function mount(panels) {
    elements = panels; elements.ui.configureSimulation(simulation);
    mountStudioPanels(elements, 'D01_motion_generation', page.intro);
    elements.library = insertStudioLibrary(elements.interaction, msg.studio.motions,
      `${button('new', msg.studio.newMotion, Plus, 'catalog-item studio-new')}<div class="catalog-items studio-actions scroll-edge-fade"></div><input type="file" class="studio-import" accept=".zip" hidden>`,
      `<div class="studio-heading-actions">${button('playlist', msg.studio.playlist, List, 'studio-import-button')}${button('import', msg.studio.import, Import, 'studio-import-button')}</div>`);
    motionStream.mount(elements.interaction);
    sidebarLayout = observeStudioSidebar(elements);
    if (!state.session) {
      state.session = { id: randomUUID(), title: '', createdAt: new Date().toISOString(), messages: [], events: [], draft: '' };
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
      if (suggestion && !busy) { state.session.draft = suggestion.dataset.suggestion; elements.detail.querySelector('textarea').value = state.session.draft; sidebarLayout.resizeComposer(); elements.detail.querySelector('textarea').focus(); return; }
      const sessionDeletion = event.target.closest('[data-delete-session]');
      if (sessionDeletion && !busy) {
        const id = sessionDeletion.dataset.deleteSession;
        state.sessions = state.sessions.filter((session) => session.id !== id);
        if (state.session?.id === id) state.session = { id: randomUUID(), title: '', createdAt: new Date().toISOString(), messages: [], events: [], draft: '' };
        renderPanel(); return;
      }
      const play = event.target.closest('[data-play-motion]'); if (play) { playMotion(play.dataset.playMotion); return; }
      if (event.target.closest('.demo-toggle')) { playMotion(currentMotion()?.id); return; }
      const queueItem = event.target.closest('[data-queue-index]');
      if (queueItem) { advancePlaylist(Number(queueItem.dataset.queueIndex)); return; }
      const deletion = event.target.closest('[data-delete-motion]');
      if (deletion && !busy) {
        const id = deletion.dataset.deleteMotion;
        if (state.actions.find((a) => a.id === id)?.readonly) return;
        state.actions = state.actions.filter((a) => a.id !== id); state.drafts.delete(id);
        state.playlist = state.playlist.filter((item) => item !== id);
        queueIndex = 0;
        if (state.selected === id) { stopPlayback(); state.selected = null; state.panel = 'none'; }
        renderList(); renderPanel(); return;
      }
      const motion = event.target.closest('[data-motion]');
      if (motion) {
        if (inPlaylist()) editPlaylist(motion.dataset.motion);
        else openAction(motion.dataset.motion);
        return;
      }
      const history = event.target.closest('[data-session]'); if (history && !busy) { state.session = state.sessions.find((s) => s.id === history.dataset.session); state.panel = 'chat'; renderPanel(); return; }
      const action = event.target.closest('[data-studio]')?.dataset.studio;
      if (!action) return;
      if (action === 'playlist' || (action === 'back' && inPlaylist())) togglePlaylist();
      else if (action === 'loop') {
        const clip = selected(), loop = !loopEnabled(clip);
        loopOverrides.set(clip, loop);
        runtime.send('loop', { track: trackFor(clip), loop });
        updatePlayback();
      }
      else if (action === 'next') advancePlaylist();
      else if (action === 'clear-list') {
        stopPlayback(); state.playlist = []; queueIndex = 0;
        renderList(); renderPlaylist();
      }
      else if (action === 'new') openNew();
      else if (action === 'new-session') openNew(true);
      else if ((action === 'settings' || action === 'history') && !busy) {
        state.panel = action;
        renderPanel();
        elements?.detail.querySelector(action === 'settings' ? '[name="baseUrl"]' : '[data-studio="back"]')?.focus({ preventScroll: true });
      }
      else if (action === 'back') {
        const previous = state.panel;
        if (previous === 'settings') apiSettings.save();
        state.panel = state.session ? 'chat' : 'none';
        renderPanel();
        if (state.panel === 'chat') elements?.detail.querySelector(`[data-studio="${previous}"]`)?.focus({ preventScroll: true });
      }
      else if (action === 'stop') stop();
      else if (action === 'regenerate') await compileAction();
      else if (action === 'fold-tool') { const id = event.target.closest('[data-tool-source]').dataset.toolSource; const preview = previews.find((p) => p.event.id === id); if (preview) { preview.event.folded = !(preview.event.folded ?? true); preview.fold(); } }
      else if (action === 'fold') { const draft = state.drafts.get(state.selected) || {}; state.drafts.set(state.selected, { ...draft, folded: !(draft.folded ?? true) }); fold(); }
      else if (action === 'export') await exportActions();
      else if (action === 'import' && !busy) elements.library.querySelector('.studio-import').click();
    };
    elements.library.onclick = elements.detail.onclick = click;
    elements.detail.onsubmit = (event) => { event.preventDefault(); if (state.panel === 'settings') { apiSettings.save(); state.panel = state.session ? 'chat' : 'none'; renderPanel(); } else void sendMessage(); };
    elements.detail.oninput = ({ target }) => {
      if (target.matches('[name="speech"]') && state.session) {
        state.session.speech = target.checked;
      } else if (target.matches('textarea') && state.session) { state.session.draft = target.value; sidebarLayout.resizeComposer(); }
      else if (target.matches('.demo-seek') && playbackAvailable()) {
        const action = currentMotion(), track = trackFor(action), time = Number(target.value);
        const positions = playback.track === track ? undefined : action.positions;
        playback = { track, time, playing: false, playlist: inPlaylist() };
        audio.cue(track, action.audio, time);
        runtime.send('seek', { track, positions, loop: loopEnabled(action), continuous: action.loop, playlist: inPlaylist(), time, sequence: ++sequence }); syncAudio(); updatePlayback();
      }
    };
    elements.detail.onkeydown = (event) => { if (event.target.matches('textarea') && event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void sendMessage(); } };
    elements.library.onchange = async ({ target }) => {
      if (!target.matches('.studio-import') || !target.files[0]) return;
      const file = target.files[0]; target.value = '';
      if (file.size > 16 * 1024 * 1024) { onError(msg.studio.size); return; }
      setBusy(true);
      try {
        const records = await runtime.call('import', new Uint8Array(await file.arrayBuffer()));
        if (disposed) return;
        for (const record of records) {
          const source = record.mode === 'direct' ? formatDirect(JSON.parse(record.source)) : record.source;
          const action = commitMotion({ source, result: record, name: uniqueName(record.metadata.name) }); state.selected = action.id;
        }
        state.panel = 'action';
      } catch (error) { if (!disposed) onError(error.message); } finally { if (!disposed) setBusy(false); }
    };
  }
  return { ready, mount, suspendMotion: motionStream.suspend,
    attach(model) { visual = model; visual.setEnvironmentGhosted(motionStream.tracking); if (latestFrame) visual.update(latestFrame); },
    resetScene() { if (!motionStream.reset()) { sequence++; runtime.send('reset'); } },
    dispose({ preserveUI = false } = {}) {
      disposed = true; audio.dispose(); speech.dispose(); exampleSpeech.dispose(); motionStream.dispose(); visual?.setEnvironmentGhosted(false); controller?.abort(); apiSettings.dispose(); runtime.dispose();
      sidebarLayout?.dispose();
      const release = () => { destroyEditor(); if (elements) { elements.library.remove(); elements.detail.hidden = false; elements.detail.onclick = elements.detail.oninput = elements.detail.onsubmit = elements.detail.onkeydown = null; } };
      if (preserveUI) return release; release();
    },
  };
}
