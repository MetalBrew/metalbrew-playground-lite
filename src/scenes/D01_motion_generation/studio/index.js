import { setPressed } from '../../../ui/choice-state.js';
import './style.css';
import { locale, msg } from '../../../locales/index.js';
import { createSuggestionPicker } from './suggestions.js';
import { createMotionStream } from '../../../sim2real/motion.js';
import '../../../notebook/style.css';
import { motion } from '../../../ui/lite-motion.js';
import Check from '@icon-park/svg/es/icons/CheckOne';
import Code from '@icon-park/svg/es/icons/FileCode';
import Motion from '@icon-park/svg/es/icons/AssemblyLine';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Database from '@icon-park/svg/es/icons/Data';
import Box from '@icon-park/svg/es/icons/Dropbox';
import Right from '@icon-park/svg/es/icons/ArrowRight';
import Plus from '@icon-park/svg/es/icons/Plus';
import Import from '@icon-park/svg/es/icons/Download';
import List from '@icon-park/svg/es/icons/ListNumbers';
import Delete from '@icon-park/svg/es/icons/Delete';
import Key from '@icon-park/svg/es/icons/Key';
import FileEditing from '@icon-park/svg/es/icons/FileEditing';
import Close from '@icon-park/svg/es/icons/Close';
import History from '@icon-park/svg/es/icons/History';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Down from '@icon-park/svg/es/icons/Down';
import { isDemoPIN, redeemDemoAPI } from '../../../demos/config.js';
import { edgeViewport, observeScrollEdges, updateKeyedList } from '../../../ui/list.js';
import { randomUUID } from '../../../authoring/uuid.js';
import { button, escape, insertStudioLibrary, markdown, mountStudioPanels, pageHeading, sendButton } from '../../../authoring/panels.js';
import { glyph } from '../../../ui/lite-icons.js';
import { enterStudioPanel, observeStudioSidebar, revealStudioPanel } from '../../../authoring/sidebar.js';
import { createStudioRuntime } from './runtime.js';
import { studioState as state, commitMotion, deliverMotion, uniqueName } from './store.js';
import { loadAPI } from '../../../authoring/api.js';
import { createModelSettings } from '../../../authoring/api-settings.js';
import { checkNativeVideo } from './references.js';
import { formatDirect } from './direct.js';
import { createMotionPlayer, motionBadges, soundButton, trackFor } from './player.js';
import { createSpeechSettings, loadSpeechKey } from './speech-settings.js';
import { createSpeechRuntime } from './speech-runtime.js';
import { createPresetLoader, presetRow } from './presets.js';
import { createSpeechPlayback } from './speech-playback.js';

function rich(text) {
  const template = document.createElement('template'); template.innerHTML = markdown.parse(text || '');
  for (const link of template.content.querySelectorAll('a')) {
    if (!/^https?:\/\//i.test(link.getAttribute('href') || '')) link.removeAttribute('href');
    link.target = '_blank'; link.rel = 'noopener noreferrer';
  }
  for (const image of template.content.querySelectorAll('img')) image.replaceWith(document.createTextNode(image.alt));
  return template.innerHTML;
}
const toolNames = { compose_music: 'music', inspect_video: 'frames', native_video: 'native', analyze_video: 'analyze', list_files: 'inspect', read_file: 'read', measure_pose: 'measure', synthesize_speech: 'speech', write_motion: 'create', run_python: 'run', deliver_motion: 'validate', write_frames: 'write', read_track: 'readTrack', edit_tracks: 'editTrack' };
const toolIcons = { run_python: Terminal, deliver_motion: Database, write_frames: Code };
function toolStatus(call, symbol = toolIcons[call.name] || Code) {
  const label = call.delivered ? msg.studio.done : msg.studio[toolNames[call.name]] || call.name, running = call.state === 'running';
  return `${glyph(running ? Refresh : call.delivered ? Check : symbol, 14)}<span class="studio-tool-label">${escape(label)}</span>`;
}
function toolResultHTML({ name, result, delivered }) {
  if (!result || delivered || result.passed === true || (name === 'read_file' && result.path?.endsWith('/motion.npz'))) return '';
  const details = result.passed === false ? result.errors : name === 'compose_music' && result.music_id
    ? { tracks: result.tracks, notes: result.notes, seconds: result.seconds, peak_db: result.peak_db, rms_db: result.rms_db }
    : result;
  return `<pre>${escape(JSON.stringify(details, null, 2))}</pre>`;
}
function newSession() {
  return { id: randomUUID(), title: '', createdAt: new Date().toISOString(), messages: [], events: [], draft: '', attachments: [] };
}

export function createStudio({ page, environment, stage, generation, resource, progress, onError }) {
  let player, elements, visual, latestFrame, robot, simulation, disposed = false, busy = false, controller, sourceDialog, sidebarLayout;
  let releasePanelEdges;
  let visiblePanel, chatSession, revealPanel = false, renderVersion = 0;
  const chatItems = new Map(), actionRows = new Map(), loopOverrides = new WeakMap();
  let importing = [];
  const inPlaylist = () => state.panel === 'playlist';
  const loopEnabled = (clip) => loopOverrides.get(clip) ?? clip.loop;
  let sequence = 0, queueIndex = 0, cycling = false, chatBack = 'none';
  const currentMotion = () => inPlaylist() ? state.actions.find((clip) => clip.id === state.playlist[queueIndex]) : selected();
  const apiSettings = createModelSettings({
    capability: { label: msg.studio.nativeInput, labels: msg.studio.videoSupport, check: checkNativeVideo },
    submit: `<button type="submit" class="primary">${msg.common.save}</button>`,
  });
  const speechSettings = createSpeechSettings();
  apiSettings.fields.querySelector('.studio-settings-actions').before(speechSettings.fields);
  let activeClip, playback = { time: 0, playing: false }, motionEpoch = 0, streaming = '', compiling = false;
  let presets;
  const speech = createSpeechRuntime((file) => { if (!disposed) resource({ id: generation, ...file }); });
  const audio = createSpeechPlayback(onError);
  const runtime = createStudioRuntime(environment, generation, { message(data) {
    if (disposed) return;
    if (data.type === 'download') resource(data);
    else if (data.type === 'import-items') {
      importing = data.names.map((name, index) => ({ id: importing[index]?.id ?? randomUUID(), loading: true, metadata: { name } }));
      renderList();
    }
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
    else if (data.type === 'model-ready') {
      progress('worker', 'done');
      robot = data.robot; simulation = data.simulation; elements?.ui.configureSimulation(data.simulation);
      if (motionStream.tracking) motionStream.reset(); else updatePlayback();
    }
    else if (data.type === 'playback' && !motionStream.returning) {
      if ((data.sequence ?? 0) !== sequence) return;
      playback = data; syncAudio(); updatePlayback();
      if (data.finished && cycling) advancePlaylist();
    }
    else if (data.type === 'playback-error') onError(data.message);
    else if (data.type === 'validation-progress' && compiling) sourceDialog?.progress(msg.studio.validating(data.time.toFixed(1), data.duration.toFixed(1)));
  }, error: (error) => { if (!disposed) onError(error.message); } });
  const harnessOptions = {
    loadPreset: action => presets.load(action),
    skills: page.skills, robotGuide: page.robotGuide, examples: page.examples, actions: () => state.actions,
    measure: (poses) => runtime.call('measure_pose', poses),
    compile: source => runtime.call('compile', { source }),
    compose: value => runtime.call('music', value),
    transform: value => runtime.call('transform', value),
    synthesize: speech.synthesize,
    async deliver(input, signal) {
      const action = await deliverMotion(input, runtime, signal);
      if (activeClip?.id === action.id) stopPlayback();
      renderList();
      return action;
    },
  };
  const ready = runtime.ready.then(data => {
    presets = createPresetLoader(environment.scene, data.robot);
    if (!state.initialized) {
      state.actions.push(...page.examples.map(presetRow));
      state.initialized = true;
    }
    return data;
  });

  const selected = () => state.actions.find((a) => a.id === state.selected);
  const playbackAvailable = () => !!robot && !motionStream.returning;
  const motionStream = createMotionStream({
    prepare: async () => {
      const { robot } = await ready;
      return { joints: robot.joint_names, home: robot.home };
    },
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
      resetPlayback(real ? ++motionEpoch : 0);
      updatePlayback();
    },
    disconnect(returning) {
      motionEpoch++;
      visual?.setEnvironmentGhosted(false);
      runtime.send('motion-disconnect');
      if (returning) resetPlayback();
      updatePlayback();
    },
  });
  function stop() { controller?.abort(); runtime.cancel(); }
  function setBusy(value) {
    busy = value;
    syncComposer(elements?.detail.querySelector('.studio-composer'));
    renderList(); renderPanel();
  }
  function syncComposer(composer) {
    if (!composer) return;
    const input = composer.querySelector('textarea');
    if (input.value !== (state.session?.draft || '')) input.value = state.session?.draft || '';
    input.disabled = busy;
    const send = composer.querySelector('.studio-send');
    if (send.classList.contains('studio-stop') !== busy) send.outerHTML = sendButton(busy);
    composer.querySelector('[data-studio="attach"]').disabled = busy;
    const strip = composer.querySelector('.studio-attachments');
    strip.replaceChildren();
    for (const media of state.session.attachments) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.removeMedia = media.id;
      remove.disabled = busy;
      remove.title = msg.common.delete(media.file.name);
      remove.setAttribute('aria-label', remove.title);
      remove.innerHTML = `<span translate="no">${escape(media.file.name)}</span>${glyph(Close, 14)}`;
      strip.append(remove);
    }
  }
  function attachFiles(files) {
    if (busy || state.panel !== 'chat') return;
    for (const file of files) {
      if (!/^(video|image)\//.test(file.type) || !file.size) { elements.ui.toast(msg.studio.badFile); continue; }
      state.session.attachments.push({ file, id: 'media_' + randomUUID().slice(0, 8) });
    }
    syncComposer(elements.detail.querySelector('.studio-composer'));
    sidebarLayout.resizeComposer();
  }
  function renderList() {
    if (!elements) return;
    const list = elements.library.querySelector('.studio-actions');
    const rows = importing.length ? [...importing].reverse().concat(state.actions) : state.actions;
    updateKeyedList(list, actionRows, rows, ({ id }) => id, (action, previous) => {
      const row = previous ?? document.createElement('div');
      const order = state.playlist.indexOf(action.id);
      const active = inPlaylist() ? order >= 0 : state.selected === action.id;
      const number = inPlaylist() ? `<span class="studio-playlist-index">${order < 0 ? '' : order + 1}</span>` : '';
      if (!previous) {
        row.className = 'studio-action-row';
        const item = document.createElement('button');
        item.type = 'button'; item.className = 'catalog-item studio-action';
        row.append(item);
      }
      const item = row.firstElementChild;
      const loading = !!action.loading;
      const badges = loading ? `<span class="studio-import-status" role="status">${msg.studio.importing}</span>` : motionBadges(action);
      const content = `${number}<span class="catalog-label" translate="${action.readonly ? 'yes' : 'no'}">${escape(action.metadata.name)}</span>${badges}`;
      if (item.dataset.content !== content) { item.innerHTML = content; item.dataset.content = content; }
      if (loading) {
        item.disabled = true;
        item.setAttribute('aria-busy', 'true');
        return row;
      }
      if (item.disabled) {
        item.disabled = false;
        item.removeAttribute('aria-busy');
        if (!motion.reduced()) item.animate([{ opacity: .65 }, { opacity: 1 }], motion.panel);
      }
      if (!item.dataset.motion) item.dataset.motion = action.id;
      item.classList.toggle('active', active);
      if (inPlaylist() && order === queueIndex) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
      setPressed(item, active);
      let remove = item.nextElementSibling;
      if (inPlaylist() || action.readonly) remove?.remove();
      else {
        if (!remove) {
          remove = document.createElement('button');
          remove.type = 'button'; remove.dataset.deleteMotion = action.id; remove.className = 'studio-icon studio-danger';
          remove.innerHTML = glyph(Delete, 15);
          row.append(remove);
        }
        const title = msg.common.delete(action.metadata.name);
        if (remove.title !== title) { remove.title = title; remove.setAttribute('aria-label', title); }
        remove.disabled = busy;
      }
      return row;
    });
    elements.library.querySelector('.studio-library-buttons').hidden = inPlaylist();
    const playlist = elements.library.querySelector('[data-studio="playlist"]');
    setPressed(playlist, inPlaylist());
    playlist.title = inPlaylist() ? msg.studio.exitPlaylist : msg.studio.playlistHint;
    elements.library.querySelector('[data-studio="clear-list"]').hidden = !inPlaylist() || !state.playlist.length;
    elements.library.querySelector('[data-studio="import"]').disabled = busy || inPlaylist();
  }
  function motionTitle(action, version = action.metadata.version) {
    return `<span class="studio-motion-info"><span class="studio-motion-label">${msg.studio.motionLabel(glyph(Motion, 15))}</span><span class="studio-motion-name"><bdi translate="${action.readonly ? 'yes' : 'no'}">${escape(action.metadata.name)}</bdi> ${motionBadges(action, version)}</span><small>${msg.studio.duration(Number(action.report.metrics.duration.toFixed(1)), action.report.metrics.frames)}</small></span>`;
  }
  async function showEditor(options) {
    try {
      const { openSourceDialog } = await import('./source-dialog.js');
      if (disposed || sourceDialog) return;
      sourceDialog = openSourceDialog({ ...options, onClose: () => { sourceDialog = null; } });
    } catch (error) { if (!disposed) onError(error.message); }
  }
  function showSource(action) {
    if (!action) return;
    const draft = state.drafts.get(action.id);
    showEditor({
      action, label: action.metadata.name,
      source: draft?.source ?? action.source,
      change: source => state.drafts.set(action.id, { source, version: draft?.version ?? action.metadata.version }),
      regenerate: action.readonly || busy ? null : async source => {
        if (draft && draft.version !== action.metadata.version) throw new Error(msg.studio.updated);
        compiling = true;
        setBusy(true);
        try {
          const result = await runtime.call('compile', { source });
          if (disposed) return;
          if (!result.report.passed) throw new Error(JSON.stringify(result.report.errors, null, 2));
          const input = { source, result, name: action.metadata.name, actionId: action.id, baseVersion: action.metadata.version };
          await deliverMotion(input, runtime);
          if (disposed) return;
          if (activeClip === action) stopPlayback();
          state.drafts.delete(action.id);
        } finally {
          compiling = false;
          if (!disposed) setBusy(false);
        }
      },
    });
  }
  function togglePlaylist() {
    selection++;
    state.panel = inPlaylist() ? 'none' : 'playlist';
    if (cycling) state.selected = activeClip?.id;
    if (playback.playing) stopPlayback();
    cycling = false;
    renderList(); renderPanel();
  }
  // Fetch in parallel but append in click order, even on a slow connection.
  let playlistEdits = Promise.resolve();
  function editPlaylist(id) {
    const action = state.actions.find(a => a.id === id);
    const ticket = selection;
    const ready = ensureReady(action);
    playlistEdits = playlistEdits.then(async () => {
      if (!await ready || disposed || !inPlaylist() || ticket !== selection) return;
      const index = state.playlist.indexOf(id);
      if (index < 0) state.playlist.push(id);
      else removeFromQueue(index);
      renderList(); renderPlayer();
      actionRows.get(id)?.firstElementChild.focus({ preventScroll: true });
    });
  }
  function removeFromQueue(index) {
    if (index < 0) return;
    if (cycling && index === queueIndex) { cycling = false; stopPlayback(); }
    state.playlist.splice(index, 1);
    if (index < queueIndex) queueIndex--;
    if (queueIndex >= state.playlist.length) queueIndex = 0;
    if (!state.playlist.length) cycling = false;
  }
  function advancePlaylist() {
    if (!playbackAvailable() || !state.playlist.length || !inPlaylist()) return;
    queueIndex = (queueIndex + 1) % state.playlist.length;
    renderList(); renderPlayer();
    playMotion(state.playlist[queueIndex], true);
  }
  function resetPlayback(motionEpoch) {
    playback = { time: 0, playing: false };
    syncAudio();
    runtime.send('reset', { motionEpoch, sequence: ++sequence });
  }
  function stopPlayback() {
    runtime.send('pause', { sequence: ++sequence });
  }
  const pick = createSuggestionPicker();
  let suggestions;
  function changeSuggestions() {
    suggestions = pick(state.actions, state.sessions);
  }
  function welcomeHTML() {
    if (!suggestions) changeSuggestions();
    return `<div class="studio-welcome"><div class="studio-ideas-heading">
      <h2>${msg.studio.promptFirst}<br>${msg.studio.promptSecond}</h2>
      ${button('shuffle', msg.studio.shuffle, Refresh)}
    </div><div class="studio-suggestions" aria-live="polite" translate="no"></div></div>`;
  }
  function renderSuggestions() {
    const list = elements.detail.querySelector('.studio-suggestions');
    if (!list) return;
    list.innerHTML = suggestions.map(pair =>
      `<button type="button" data-suggestion><span>${escape(pair[locale === 'en' ? 1 : 0])}</span>${glyph(Right, 18)}</button>`
    ).join('');
  }
  function shuffleSuggestions() {
    changeSuggestions();
    renderSuggestions();
    if (motion.reduced()) return;
    const root = elements.detail;
    root.querySelector('[data-studio=shuffle] .icon').animate([{ rotate: '0deg' }, { rotate: '360deg' }], motion.layout);
    root.querySelectorAll('[data-suggestion]').forEach((item, i) => {
      item.animate([{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }], { ...motion.panel, delay: 35 * i, fill: 'backwards' });
    });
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
    const navigation = button('history', msg.studio.chats, History, 'studio-tab', busy) + button('settings', msg.common.settings, Key, 'studio-tab', busy);
    const header = pageHeading(msg.studio.generate, chatBack === 'history' ? msg.studio.backChats : msg.studio.backList);
    const chatContent = `<div class="studio-messages" aria-live="polite">${events.length ? items.map((event) => {
      if (event.type === 'user') return `<article class="studio-message user" data-chat-item="${event.key}"><div>${escape(event.text)}</div>${(event.files || []).map(name => `<small translate="no">${escape(name)}</small>`).join('')}</article>`;
      if (event.type === 'assistant') return `<article class="studio-message assistant" data-chat-item="${event.key}"><div class="notebook-markdown">${rich(event.text)}</div></article>`;
      if (event.type === 'delivery') {
        const action = state.actions.find((a) => a.id === event.id);
        if (!action) return `<div class="studio-delivery" data-chat-item="${event.key}">${escape(event.name)} V${event.version} · ${msg.studio.deleted}</div>`;
        return `<button type="button" class="studio-delivery" data-chat-item="${event.key}" data-motion="${escape(event.id)}" title="${msg.studio.openPlayer}">${motionTitle(action, event.version)}${glyph(Right, 20)}</button>`;
      }
      if (event.type === 'error') return `<p class="studio-error" data-chat-item="${event.key}">${escape(event.text)}</p>`;
      const calls = event.events, current = calls.at(-1);
      const active = event === activeTools, groups = [];
      for (const call of calls) {
        if (groups.at(-1)?.at(-1).name === call.name) groups.at(-1).push(call);
        else groups.push([call]);
      }
      const count = groups.at(-1).length, expanded = active || !!calls[0].expanded;
      const completed = calls.findLast((call) => call.delivered);
      const status = active ? { name: msg.studio.thinking, state: 'running' } : completed || current;
      const generation = calls.findLast((call) => call.name === 'deliver_motion');
      const generating = active && generation?.state === 'running', compiled = generation?.state === 'done';
      return `<div class="studio-tool-event" data-chat-item="${escape(event.key)}" data-progress="${escape(current.id)}-${current.state}-${active}" data-tool-count="${!active && count > 1 ? count : 0}"><details data-tool-group="${escape(event.key)}" class="studio-tool ${status.state}${!active && completed ? ' studio-completion' : ''}" ${expanded ? 'open' : ''}><summary aria-expanded="${expanded}" aria-busy="${active}">${toolStatus(status)}${!active && count > 1 ? `<span class="studio-tool-count" aria-label="${msg.studio.calls(count)}">${count}</span>` : ''}${glyph(Down, 12)}</summary><div class="studio-tool-calls">${groups.map((group) => {
        const call = group.at(-1);
        return `<details class="studio-tool-call ${call.state}" data-call-group="${escape(group[0].id)}" data-tool-count="${group.length > 1 ? group.length : 0}"><summary aria-busy="${call.state === 'running'}">${toolStatus(call)}${call.rows !== undefined ? `<span class="studio-tool-rows" data-frame-progress="${escape(call.id)}">${msg.studio.lines(call.rows)}</span>` : ''}${group.length > 1 ? `<span class="studio-tool-count" aria-label="${msg.studio.calls(group.length)}">${group.length}</span>` : ''}</summary>${group.map(item => (item.source ? `<button type="button" data-tool-source="${escape(item.id)}" class="studio-script">${glyph(Code, 16)}edit_motion.py</button>` : '') + toolResultHTML(item)).join('')}</details>`;
      }).join('')}</div></details>${generating || compiled ? `<div class="studio-tool studio-generated ${generating ? 'running' : 'done'}" data-chat-asset="generation-${escape(event.key)}" data-progress="${generating ? 'running' : 'done'}" role="status"><div class="studio-status-row">${toolStatus({ name: generating ? msg.studio.generating : msg.studio.generated, state: generating ? 'running' : 'done' }, Database)}</div></div>` : ''}</div>`;
    }).join('') : welcomeHTML()}<div class="studio-stream notebook-markdown">${escape(streaming)}</div></div>`;
    elements.detail.innerHTML = header.replace('</header>', `<div class="studio-heading-actions">${navigation}</div></header>`) + `<div class="studio-chat${events.length ? '' : ' is-empty'}">${edgeViewport('chat-viewport', chatContent)}<form class="studio-composer"><div class="studio-compose-surface"><input type="file" class="studio-media" multiple accept="image/*,video/*" hidden><div class="studio-attachments"></div><div class="studio-compose-row">${button('attach', msg.studio.attach, Plus, 'studio-icon')}<textarea rows="1" aria-label="${msg.studio.description}" placeholder="${msg.studio.placeholder}">${escape(session?.draft || '')}</textarea>${sendButton(busy)}</div></div></form></div>`;
    if (!events.length) renderSuggestions();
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
    const messages = elements.detail.querySelector('.studio-messages');
    if (events.length) messages.scrollTop = messages.scrollHeight;
    releasePanelEdges = observeScrollEdges(messages);
  }
  function renderSettings() {
    elements.detail.innerHTML = pageHeading(msg.common.settings) + '<form class="studio-body studio-settings"></form>';
    elements.detail.lastElementChild.append(apiSettings.fields);
    if (visiblePanel !== 'settings') { apiSettings.open(); speechSettings.open(); }
  }
  function renderHistory() {
    const create = button('new-session', msg.studio.newChat, Plus, 'studio-icon', busy);
    const history = `<div class="studio-body studio-history">${state.sessions.length ? state.sessions.map((session) => `<div class="studio-history-row"><button type="button" data-session="${session.id}" ${busy ? 'disabled' : ''}><strong translate="no">${escape(session.title)}</strong><small>${new Date(session.createdAt).toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' })}</small></button><button type="button" data-delete-session="${session.id}" class="studio-icon studio-danger" title="${msg.studio.deleteChat}" aria-label="${msg.studio.deleteNamed(escape(session.title))}" ${busy ? 'disabled' : ''}>${glyph(Delete, 15)}</button></div>`).join('') : `<div class="studio-empty-history">${glyph(Box, 54)}<p>${msg.studio.empty}</p></div>`}</div>`;
    elements.detail.innerHTML = pageHeading(msg.studio.chats, msg.studio.backList).replace('</header>', create + '</header>') + edgeViewport('history-viewport', history);
    releasePanelEdges = observeScrollEdges(elements.detail.querySelector('.studio-history'));
  }
  function renderPanel() {
    if (!elements || disposed) return;
    const changed = visiblePanel !== state.panel || (state.panel === 'chat' && chatSession !== state.session?.id), version = ++renderVersion;
    if (changed && visiblePanel === 'settings') speechSettings.close();
    if (changed) revealPanel = true;
    const messages = elements.detail.querySelector('.studio-messages');
    const starting = state.panel === 'chat' && messages?.querySelector('.studio-welcome') && state.session?.events.length;
    releasePanelEdges?.();
    releasePanelEdges = undefined;
    elements.library.hidden = !['none', 'playlist'].includes(state.panel);
    elements.detail.classList.toggle('is-agent', state.panel === 'chat');
    elements.detail.classList.toggle('is-empty-chat', state.panel === 'chat' && !state.session?.events.length);
    elements.detail.classList.toggle('is-history', state.panel === 'history');
    elements.detail.hidden = !elements.library.hidden;
    if (state.panel === 'chat') renderChat();
    else if (state.panel === 'settings') renderSettings();
    else if (state.panel === 'history') renderHistory();
    else elements.detail.innerHTML = '';
    renderPlayer();
    if (changed && !elements.library.hidden && !['none', 'playlist'].includes(visiblePanel)) enterStudioPanel([elements.library]);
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
  function openNew(fromHistory = false) {
    if (busy && !state.session) return;
    if (!busy && (fromHistory || !state.session || state.session.events.length)) state.session = newSession();
    if (!busy) changeSuggestions();
    chatBack = fromHistory ? 'history' : 'none';
    state.panel = 'chat';
    renderPanel();
    elements.detail.querySelector('textarea')?.focus({ preventScroll: true });
  }
  function renderPlayer() {
    const clip = currentMotion();
    player.render(clip?.positions ? clip : null, inPlaylist(), audio.muted, busy);
    updatePlayback();
  }
  let selection = 0;
  async function ensureReady(action) {
    if (action.positions) return true;
    action.loading = true;
    renderList();
    try {
      await presets.load(action);
      return !disposed;
    } catch (error) {
      if (!disposed) onError(msg.studio.exampleFailed(action.metadata.name, error.message));
      return false;
    } finally {
      delete action.loading;
      if (!disposed) renderList();
    }
  }
  async function openAction(id) {
    const ticket = ++selection;
    if (id === state.selected) return;
    if (activeClip && playback.playing) stopPlayback();
    const draft = state.drafts.get(id), action = state.actions.find(a => a.id === id);
    if (!action || (!action.positions && !await ensureReady(action)) || ticket !== selection) return;
    if (draft?.version && draft.version !== action?.metadata.version) state.drafts.delete(id);
    state.selected = id;
    renderList(); renderPlayer();
  }
  const matchesPlayback = (clip, playlist = inPlaylist()) => clip && activeClip === clip && cycling === playlist;
  function syncAudio() {
    if (!playback.track) { activeClip = null; cycling = false; }
    audio.sync(playback, activeClip);
  }
  function updatePlayback() {
    if (!elements) return;
    const available = playbackAvailable();
    if (!player.controls) return;
    const action = currentMotion(), matches = matchesPlayback(action);
    const time = matches ? playback.time : 0, playing = matches && playback.playing;
    player.controls.state(inPlaylist() ? msg.studio.playlist : msg.studio.motion, playing, matches && !playing && time >= action.report.metrics.duration, !available);
    player.position(time, playing, matches ? audio.time(playback) : time);
    const { loop } = player.controls;
    if (loop && action) {
      setPressed(loop, loopEnabled(action));
      if (loop.disabled !== !available) loop.disabled = !available;
    }
  }
  function playMotion(id, restart = false) {
    const clip = state.actions.find((action) => action.id === id); if (!clip || !playbackAvailable()) return;
    const track = trackFor(clip), playlist = restart || inPlaylist(), same = matchesPlayback(clip, playlist);
    if (!restart && same && playback.playing) {
      stopPlayback();
    } else {
      const time = !restart && same && playback.time < clip.report.metrics.duration ? playback.time : 0;
      activeClip = clip;
      cycling = playlist;
      playback = { track, time, playing: true };
      if (!same || time === 0) audio.cue(track, clip, time);
      runtime.send('play', { track, positions: same ? undefined : clip.positions, loop: !playlist && loopEnabled(clip), continuous: clip.loop, time, sequence: ++sequence });
    }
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
    const attachments = session.attachments;
    const text = input.trim() || (attachments.length ? msg.studio.mediaPrompt : '');
    if (!text) return;
    const config = loadAPI();
    if (!config.apiKey || !config.model) { state.panel = 'settings'; renderPanel(); return; }
    session.draft = '';
    session.attachments = [];
    if (!session.events.length) { session.title = text.slice(0, 36); state.sessions.unshift(session); }
    session.events.push({ type: 'user', text, files: attachments.map(m => m.file.name) });
    const responseStart = session.events.length, messageCount = session.messages.length;
    controller = new AbortController(); streaming = ''; setBusy(true);
    try {
      const { createHarness } = await import('./harness.js');
      controller.signal.throwIfAborted();
      const result = await createHarness({ ...harnessOptions, robot }).run({ config: { ...config }, speechKey: loadSpeechKey(), session, input: { text, attachments }, signal: controller.signal, event(event) {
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
        if (!response.some((event) => event.type === 'assistant') || response.some((event) => event.type === 'tool' && ['write_motion', 'run_python', 'deliver_motion', 'edit_tracks', 'synthesize_speech', 'compose_music', 'write_frames'].includes(event.name))) session.events.push({ type: 'error', text: msg.studio.undelivered });
      }
    } catch (error) {
      if (attachments.length && session.messages.length === messageCount) session.attachments = attachments;
      session.events.push({ type: 'error', text: error.name === 'AbortError' ? msg.studio.stopped : error.message }); }
    finally { streaming = ''; controller = null; if (!disposed) setBusy(false); }
  }
  async function exportActions() {
    const action = selected(); if (!action || busy) return;
    setBusy(true);
    try {
      const { id, metadata, source, npz, audio } = action;
      const bytes = await runtime.call('export', [{ id, metadata, source, npz, audio }]);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' })), link = document.createElement('a');
      link.href = url; link.download = `${metadata.name}.zip`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { onError(error.message); } finally { if (!disposed) setBusy(false); }
  }
  function mount(panels) {
    elements = panels; elements.ui.configureSimulation(simulation);
    mountStudioPanels(elements, 'D01_motion_generation', page.intro);
    elements.library = insertStudioLibrary(elements.interaction, msg.studio.motions,
      `${edgeViewport('library-viewport', '<div class="catalog-items studio-actions"></div>')}<div class="studio-library-buttons">${button('import', msg.studio.import, Import, 'studio-icon')}${button('new', msg.studio.newMotion, FileEditing, 'primary')}</div><input type="file" class="studio-import" accept=".zip" hidden>`,
      `<div class="studio-heading-actions">${button('clear-list', msg.studio.clearPlaylist, Delete, 'studio-icon')}${button('playlist', msg.studio.playlist, List, 'studio-playlist-button')}</div>`);
    player = createMotionPlayer(elements.detail.parentElement);
    elements.detail.classList.add('motion-window');
    motionStream.mount(elements.interaction);
    sidebarLayout = observeStudioSidebar(elements);
    window.addEventListener('languagechange', renderSuggestions);
    renderList(); renderPanel();
    const click = async (event) => {
      const script = event.target.closest('[data-tool-source]');
      if (script) {
        const item = state.session.events.find(item => item.id === script.dataset.toolSource);
        showEditor({ source: item.source, label: msg.studio.code });
        return;
      }
      const removal = event.target.closest('[data-remove-media]');
      if (removal && !busy) {
        state.session.attachments = state.session.attachments.filter(media => media.id !== removal.dataset.removeMedia);
        attachFiles([]); return;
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
      if (suggestion && !busy) { state.session.draft = suggestion.querySelector('span').textContent; elements.detail.querySelector('textarea').value = state.session.draft; sidebarLayout.resizeComposer(); elements.detail.querySelector('textarea').focus(); return; }
      const sessionDeletion = event.target.closest('[data-delete-session]');
      if (sessionDeletion && !busy) {
        const id = sessionDeletion.dataset.deleteSession;
        state.sessions = state.sessions.filter((session) => session.id !== id);
        if (state.session?.id === id) state.session = null;
        renderPanel(); return;
      }
      if (event.target.closest('.demo-toggle')) { playMotion(currentMotion()?.id); return; }
      const deletion = event.target.closest('[data-delete-motion]');
      if (deletion && !busy) {
        const id = deletion.dataset.deleteMotion;
        if (state.actions.find((a) => a.id === id)?.readonly) return;
        state.actions = state.actions.filter((a) => a.id !== id); state.drafts.delete(id);
        removeFromQueue(state.playlist.indexOf(id));
        if (activeClip?.id === id) stopPlayback();
        if (state.selected === id) {
          state.selected = null;
        }
        renderList(); renderPanel(); return;
      }
      const motion = event.target.closest('[data-motion]');
      if (motion) {
        if (inPlaylist()) editPlaylist(motion.dataset.motion);
        else openAction(motion.dataset.motion);
        return;
      }
      const history = event.target.closest('[data-session]'); if (history && !busy) { chatBack = 'history'; state.session = state.sessions.find((s) => s.id === history.dataset.session); state.panel = 'chat'; renderPanel(); return; }
      const action = event.target.closest('[data-studio]')?.dataset.studio;
      if (!action) return;
      if (action === 'shuffle' && !busy) shuffleSuggestions();
      else if (action === 'playlist') togglePlaylist();
      else if (action === 'close-player') {
        selection++;
        stopPlayback();
        state.selected = null;
        if (inPlaylist()) { cycling = false; state.panel = 'none'; }
        renderList(); renderPanel();
      }
      else if (action === 'source') showSource(selected());
      else if (action === 'attach' && !busy) elements.detail.querySelector('.studio-media').click();
      else if (action === 'mute') {
        audio.muted = !audio.muted;
        event.target.closest('[data-studio]').outerHTML = soundButton(audio.muted);
      }
      else if (action === 'loop') {
        const clip = selected(), loop = !loopEnabled(clip);
        loopOverrides.set(clip, loop);
        if (matchesPlayback(clip)) runtime.send('loop', { track: trackFor(clip), loop });
        updatePlayback();
      }
      else if (action === 'next') advancePlaylist();
      else if (action === 'clear-list') {
        selection++;
        if (cycling) stopPlayback();
        cycling = false; state.playlist = []; queueIndex = 0;
        renderList(); renderPlayer();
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
        state.panel = previous === 'settings' ? 'chat' : previous === 'chat' ? chatBack : 'none';
        renderList(); renderPanel();
        const focus = state.panel === 'none' ? elements.library.querySelector('[data-studio="new"]') : elements.detail.querySelector('[data-studio="back"]');
        focus?.focus({ preventScroll: true });
      }
      else if (action === 'stop') stop();
      else if (action === 'export') await exportActions();
      else if (action === 'import' && !busy) elements.library.querySelector('.studio-import').click();
    };
    player.panel.onclick = elements.library.onclick = elements.detail.onclick = click;
    elements.detail.onchange = ({ target }) => {
      if (!target.matches('.studio-media')) return;
      attachFiles(target.files);
      target.value = '';
    };
    elements.detail.ondragover = event => {
      if (state.panel !== 'chat' || !event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      elements.detail.classList.add('is-dropping');
    };
    elements.detail.ondragleave = event => {
      if (!elements.detail.contains(event.relatedTarget)) elements.detail.classList.remove('is-dropping');
    };
    elements.detail.ondrop = event => {
      event.preventDefault();
      elements.detail.classList.remove('is-dropping');
      attachFiles(event.dataTransfer.files);
    };
    elements.detail.onsubmit = (event) => { event.preventDefault(); if (state.panel === 'settings') { apiSettings.save(); state.panel = state.session ? 'chat' : 'none'; renderPanel(); } else void sendMessage(); };
    elements.detail.oninput = ({ target }) => {
      if (target.matches('textarea') && state.session) { state.session.draft = target.value; sidebarLayout.resizeComposer(); }
    };
    player.panel.oninput = ({ target }) => {
      if (target.matches('.demo-seek') && playbackAvailable()) {
        const action = currentMotion(), track = trackFor(action), time = Number(target.value);
        const positions = playback.track === track ? undefined : action.positions;
        cycling = inPlaylist();
        playback = { track, time, playing: false };
        activeClip = action;
        audio.cue(track, action, time);
        runtime.send('seek', { track, positions, loop: !cycling && loopEnabled(action), continuous: action.loop, time, sequence: ++sequence }); syncAudio(); updatePlayback();
      }
    };
    elements.detail.onkeydown = (event) => { if (event.target.matches('textarea') && event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void sendMessage(); } };
    elements.library.onchange = async ({ target }) => {
      if (busy || !target.matches('.studio-import') || !target.files[0]) return;
      const file = target.files[0]; target.value = ''; selection++;
      if (file.size > 16 * 1024 * 1024) { onError(msg.studio.size); return; }
      importing = [{ id: randomUUID(), loading: true, metadata: { name: file.name.replace(/\.zip$/i, '') } }];
      elements.library.querySelector('.studio-actions').scrollTop = 0;
      setBusy(true);
      try {
        const records = await runtime.call('import', new Uint8Array(await file.arrayBuffer()));
        if (disposed) return;
        for (const [index, record] of records.entries()) {
          const source = formatDirect(JSON.parse(record.source));
          const action = commitMotion({ newId: importing[index].id, source, result: record, name: uniqueName(record.metadata.name) });
          state.selected = action.id;
        }
        stopPlayback();
      } catch (error) {
        if (!disposed) onError(error.message);
      } finally {
        importing = [];
        if (!disposed) setBusy(false);
      }
    };
  }
  return { ready, mount, suspendMotion: motionStream.suspend,
    attach(model) { visual = model; visual.setEnvironmentGhosted(motionStream.tracking); if (latestFrame) visual.update(latestFrame); },
    resetScene() { if (!motionStream.reset()) resetPlayback(); },
    dispose({ preserveUI = false } = {}) {
      disposed = true; sourceDialog?.close(); audio.dispose(); speech.dispose(); presets?.dispose(); motionStream.dispose(); visual?.setEnvironmentGhosted(false); controller?.abort(); apiSettings.dispose(); speechSettings.close(); runtime.dispose();
      window.removeEventListener('languagechange', renderSuggestions);
      sidebarLayout?.dispose();
      releasePanelEdges?.();
      const release = () => { if (elements) { player.dispose(); elements.detail.classList.remove('motion-window', 'is-dropping'); elements.detail.ondrop = elements.detail.ondragleave = elements.detail.ondragover = elements.detail.onchange = null; elements.library.remove(); elements.detail.hidden = false; elements.detail.onclick = elements.detail.oninput = elements.detail.onsubmit = elements.detail.onkeydown = null; } };
      if (preserveUI) return release; release();
    },
  };
}
