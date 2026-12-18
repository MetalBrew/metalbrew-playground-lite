import { setPressed } from '../../../ui/choice-state.js';
import './style.css';
import { msg } from '../../../locales/index.js';
import { createMotionStream } from '../../../sim2real/motion.js';
import '../../../notebook/style.css';
import { motion } from '../../../ui/lite-motion.js';
import Import from '@icon-park/svg/es/icons/Download';
import List from '@icon-park/svg/es/icons/ListNumbers';
import Delete from '@icon-park/svg/es/icons/Delete';
import FileEditing from '@icon-park/svg/es/icons/FileEditing';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import { edgeViewport, observeScrollEdges, updateKeyedList } from '../../../ui/list.js';
import { randomUUID } from '../../../authoring/uuid.js';
import { glyph } from '../../../ui/lite-icons.js';
import { createStudioRuntime } from './runtime.js';
import { studioState as state, commitMotion, deliverMotion, uniqueName } from './store.js';
import { formatDirect } from './direct.js';
import { createMotionPlayer, motionBadges, soundButton, trackFor } from './player.js';
import { createMotionWelcome } from './suggestions.js';
import { createSpeechRuntime } from './speech-runtime.js';
import { createPresetLoader, presetRow } from './presets.js';
import { createSpeechPlayback } from './speech-playback.js';

import { button, escape, insertStudioLibrary, mountStudioPanels } from '../../../authoring/panels.js';
import { openWorkspace } from '../../../create/workspace.js';
import { createTopbar } from '../../../create/topbar.js';
import { motionPath, folder, saveMotion, restoreMotions, motionRecord, rebuild, mountWorkspace } from './workspace.js';

export function createStudio({ page, environment, stage, generation, resource, progress, onError }) {
  let player, elements, visual, latestFrame, robot, simulation, disposed = false, busy = false;
  let topbar, sidebar, releasePanelEdges, reportProgress;
  const lifecycle = new AbortController();
  const project = openWorkspace('D01_motion_generation', new Map());
  const examples = page.examples.map(presetRow);
  const defaults = ['demo-greeting', 'demo-electric-piano', 'demo-vanishing-coin', 'demo-steel-heartbeat'];
  const actionRows = new Map(), loopOverrides = new WeakMap();
  let importing = [];
  const inPlaylist = () => state.panel === 'playlist';
  const loopEnabled = (clip) => loopOverrides.get(clip) ?? clip.loop;
  let sequence = 0, queueIndex = 0, cycling = false;
  const currentMotion = () => inPlaylist() ? state.actions.find((clip) => clip.id === state.playlist[queueIndex]) : selected();
  let activeClip, playback = { time: 0, playing: false }, motionEpoch = 0;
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
      if (visual) { visual.update(data); stage.update(); if (elements) topbar.frame(data.status, elements.ui.observeSimulation(data.status)); }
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
    else if (data.type === 'validation-progress') reportProgress?.(msg.studio.validating(data.time.toFixed(1), data.duration.toFixed(1)));
  }, error: (error) => { if (!disposed) onError(error.message); } });
  const ready = runtime.ready.then(data => {
    presets = createPresetLoader(environment.scene, data.robot, runtime);
    restoreMotions(project, examples);
    if (!project.occupied('robot.json')) project.write('robot.json', JSON.stringify(data.robot, null, 2), 'runtime');
    // Warm the reference set without delaying scene startup or changing playback.
    for (const action of state.actions) {
      if (action.example && defaults.includes(action.id) && !project.files.has(motionPath(action.id))) {
        void ensureReady(action);
      }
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
      sidebar?.backend(real ? 'real' : 'sim');
      topbar?.environment(real ? { id: robot.id } : null);
      resetPlayback(real ? ++motionEpoch : 0);
      updatePlayback();
    },
    disconnect(returning) {
      motionEpoch++;
      visual?.setEnvironmentGhosted(false);
      sidebar?.backend('sim'); topbar?.environment(null);
      runtime.send('motion-disconnect');
      if (returning) resetPlayback();
      updatePlayback();
    },
  });

  function setBusy(value) {
    busy = value;
    renderList(); renderPlayer();
  }
  function status() {
    return { backend: motionStream.tracking ? 'real' : 'sim', busy, ready: !!robot && !disposed,
      robot: robot?.id, joints: robot?.joint_names, simulation: latestFrame?.status };
  }
  const bridge = {
    welcome: createMotionWelcome(() => state.actions),
    call: runtime.call, synthesize: speech.synthesize, robot: () => robot,
    async load(id) {
      const action = state.actions.find(a => a.id === id);
      if (!action) throw Error(msg.studio.invalidTarget);
      await ensureReady(action, true);
      const loaded = state.actions.find(a => a.id === id);
      if (!loaded) throw Error(msg.studio.invalidTarget);
      return loaded;
    },
    async select(id, version) {
      const action = state.actions.find(a => a.id === id);
      if (!action || action.metadata.version !== version) throw Error(msg.studio.updated);
      if (inPlaylist()) togglePlaylist();
      sidebar.showLibrary();
      await openAction(id);
    },
    async deliver(input, signal, progress) {
      if (busy) throw Error(msg.studio.busy);
      reportProgress = progress;
      signal.addEventListener('abort', runtime.cancel, { once: true });
      setBusy(true);
      try {
        const result = await runtime.call('compile', { source: input.source });
        signal.throwIfAborted();
        if (!result.report.passed) return result.report;
        const action = await deliverMotion({ ...input, result }, runtime, signal);
        if (activeClip?.id === action.id) stopPlayback();
        saveMotion(project, action, 'agent');
        return action;
      } finally {
        signal.removeEventListener('abort', runtime.cancel);
        reportProgress = null;
        if (!disposed) setBusy(false);
      }
    },
  };
  function renderList() {
    if (!elements) return;
    elements.updateDraft?.();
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

  function showSource(action) {
    if (!action) return;
    sidebar.reveal(motionPath(action.id));
  }
  async function regenerate() {
    const action = selected();
    if (busy || !action) return;
    setBusy(true);
    try {
      const updated = await rebuild(action, project, runtime, lifecycle.signal);
      if (activeClip === action) stopPlayback();
      saveMotion(project, updated, 'user');
    } catch (error) { if (!disposed) onError(error.message); }
    finally { if (!disposed) setBusy(false); }
  }
  function togglePlaylist() {
    selection++;
    state.panel = inPlaylist() ? 'none' : 'playlist';
    if (cycling) state.selected = activeClip?.id;
    if (playback.playing) stopPlayback();
    cycling = false;
    renderList(); renderPlayer();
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
  function renderPlayer() {
    const clip = currentMotion();
    player.render(clip?.positions ? clip : null, inPlaylist(), audio.muted, busy);
    updatePlayback();
  }
  let selection = 0;
  async function ensureReady(action, propagate = false) {
    if (!action || disposed) return false;
    if (action.positions) {
      if (action.example && !project.files.has(motionPath(action.id))) saveMotion(project, action, 'runtime', false);
      return true;
    }
    action.loading = true;
    renderList();
    try {
      if (action.example) {
        await presets.load(action);
        if (!disposed && state.actions.includes(action)) saveMotion(project, action, 'runtime', false);
      } else await rebuild(action, project, runtime, lifecycle.signal);
      return !disposed && state.actions.some(item => item.id === action.id);
    } catch (error) {
      if (propagate) throw error;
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
    const action = state.actions.find(a => a.id === id);
    if (!action || !await ensureReady(action) || ticket !== selection) return;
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

    elements.library.id = 'motion-library';
    elements.interaction.classList.add('notebook-intro');
    topbar = createTopbar({ interaction: elements.interaction, resetScene() { if (!motionStream.reset()) resetPlayback(); } });
    motionStream.mount(elements.interaction, topbar.node);
    sidebar = mountWorkspace({ panels: elements, project, stage, runtime, status, motion: bridge, onError });
    releasePanelEdges = observeScrollEdges(elements.library.querySelector('.studio-actions'));
    const regenerateButton = document.createElement('div');
    regenerateButton.innerHTML = button('regenerate', msg.studio.regenerate, Refresh, 'studio-regenerate');
    const apply = regenerateButton.firstElementChild;
    elements.library.querySelector('.studio-library-buttons').prepend(apply);
    function updateDraft() {
      const action = selected();
      apply.hidden = !action || project.files.get(motionPath(action.id)) == null ||
        (project.files.get(motionPath(action.id)) === action.source && project.files.get(folder(action.id) + 'song.music.js') === action.music?.meta.source);
      apply.disabled = busy;
    }
    elements.updateDraft = updateDraft;
    const unsubscribe = project.subscribe(changes => {
      const affected = new Set();
      for (const path of changes.keys()) {
        const id = /^actions\/([^/]+)\/(?:motion|metadata)\.json$/.exec(path)?.[1];
        if (id) affected.add(id);
      }
      for (const id of affected) {
        const index = state.actions.findIndex(action => action.id === id);
        const current = state.actions[index];
        const record = motionRecord(project, id);
        if (!record) {
          // Keep invalid JSON editable during typing. Only removal unpublishes the action.
          if (!current || current.example || (project.files.has(motionPath(id)) && project.files.has(folder(id) + 'metadata.json'))) continue;
          if (activeClip?.id === id) stopPlayback();
          removeFromQueue(state.playlist.indexOf(id));
          if (state.selected === id) state.selected = null;
          const preset = examples.find(item => item.id === id);
          state.actions.splice(index, 1, ...preset ? [preset] : []);
        } else if (!current) state.actions.unshift(record);
        else if (!current.example) {
          const { name, version } = record.metadata;
          if (current.metadata.name !== name || current.metadata.version !== version) {
            current.metadata = { ...current.metadata, name, version };
          }
        }
      }
      if (affected.size) { renderList(); renderPlayer(); }
      else updateDraft();
    });
    lifecycle.signal.addEventListener('abort', unsubscribe, { once: true });
    renderList(); renderPlayer();
    const click = async (event) => {
      if (event.target.closest('.demo-toggle')) { playMotion(currentMotion()?.id); return; }
      const deletion = event.target.closest('[data-delete-motion]');
      if (deletion && !busy) {
        const id = deletion.dataset.deleteMotion;
        if (state.actions.find((a) => a.id === id)?.readonly) return;
        if (project.occupied('actions/' + id)) project.move('actions/' + id);
        return;
      }
      const motion = event.target.closest('[data-motion]');
      if (motion) {
        if (inPlaylist()) editPlaylist(motion.dataset.motion);
        else openAction(motion.dataset.motion);
        return;
      }
      const action = event.target.closest('[data-studio]')?.dataset.studio;
      if (action === 'regenerate') await regenerate();
      else if (action === 'playlist') togglePlaylist();
      else if (action === 'close-player') {
        selection++;
        stopPlayback();
        state.selected = null;
        if (inPlaylist()) { cycling = false; state.panel = 'none'; }
        renderList(); renderPlayer();
      }
      else if (action === "source") showSource(selected());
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
      else if (action === 'new') sidebar.showAgent(true);
      else if (action === 'export') await exportActions();
      else if (action === 'import' && !busy) elements.library.querySelector('.studio-import').click();
    };
    player.panel.onclick = elements.library.onclick = click;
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
          saveMotion(project, action, 'user');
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
      disposed = true;
      sidebar?.freeze(); lifecycle.abort(); topbar?.dispose();
      audio.dispose(); speech.dispose(); presets?.dispose(); motionStream.dispose(); visual?.setEnvironmentGhosted(false); runtime.dispose();
      releasePanelEdges?.();
      const release = () => { sidebar?.dispose(); player?.dispose(); elements?.library.remove(); };
      if (preserveUI) return release;
      release();
    },
  };
}
