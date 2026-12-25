import { escape } from '../../../ui/escape.js';
import Share from '@icon-park/svg/es/icons/Share';
import { zipImport } from '../../../ui/zip-import.js';
import { setPressed } from '../../../ui/choice-state.js';
import './style.css';
import { msg } from '../../../locales/index.js';
import { createStudioControl } from '../../../sim2real/motion.js';
import '../../../notebook/style.css';
import { motion } from '../../../ui/lite-motion.js';
import Import from '@icon-park/svg/es/icons/Download';
import List from '@icon-park/svg/es/icons/ListNumbers';
import Delete from '@icon-park/svg/es/icons/Delete';
import FileEditing from '@icon-park/svg/es/icons/FileEditing';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import { edgeViewport, observeScrollEdges, updateKeyedList } from '../../../ui/list.js';
import { randomUUID } from '../../../authoring/uuid.js';
import { glyph, icon } from '../../../ui/lite-icons.js';
import { createStudioRuntime } from './runtime.js';
import { studioState as state, commitMotion, deliverMotion, uniqueName } from './store.js';
import { formatDirect } from './direct.js';
import { createMotionPlayer, motionBadges, soundButton, trackFor } from './player.js';
import { createMotionWelcome } from './suggestions.js';
import { createSpeechRuntime } from './speech-runtime.js';
import { createPresetLoader, presetRow } from './presets.js';
import { createSpeechPlayback } from './speech-playback.js';

import { button, insertStudioLibrary, mountStudioPanels } from '../../../authoring/panels.js';
import { download, openWorkspace } from '../../../workspace/store.js';
import { createTopbar } from '../../../ui/topbar.js';
import { mountWorkspace } from '../../../authoring/workspace.js';
import { motionPath, folder, saveMotion, restoreMotions, motionRecord, rebuild } from './workspace.js';

export function createStudio({ page, stage, environment, generation, resource, progress, onError }) {
  let player,
    elements,
    visual,
    pendingFrame,
    simulationStatus,
    speed,
    robot,
    simulation,
    disposed = false,
    busy = false;
  let topbar, sidebar, releasePanelEdges, reportProgress;
  const lifecycle = new AbortController();
  const project = openWorkspace('D01_motion_generation', new Map());
  const examples = page.examples.map(presetRow);
  const actionRows = new Map(),
    loopOverrides = new WeakMap();
  let importing = [];
  const inPlaylist = () => state.panel === 'playlist';
  const loopEnabled = (clip) => loopOverrides.get(clip) ?? clip.loop;
  let sequence = 0,
    queueIndex = 0,
    cycling = false;
  const currentMotion = () =>
    inPlaylist() ? state.actions.find((clip) => clip.id === state.playlist[queueIndex]) : selected();
  let activeClip,
    playback = { time: 0, playing: false },
    motionEpoch = 0;
  let presets;
  const speech = createSpeechRuntime((file) => {
    if (!disposed) resource({ id: generation, ...file });
  });
  const audio = createSpeechPlayback((error) => {
    if (playback.audioClock) stopPlayback();
    onError(error);
  });
  const runtime = createStudioRuntime(environment, generation, {
    message(data) {
      if (disposed) return;
      if (data.type === 'environment') elements?.ui.configurePython(data.packages ? data : null);
      else if (data.type === 'download') resource(data);
      else if (data.type === 'package') {
        const label = elements?.detail.querySelector('.notebook-running-label');
        if (label) label.textContent = data.name ? msg.notebook.installing(data.name) : '';
      } else if (data.type === 'import-items') {
        importing = data.names.map((name, index) => ({
          id: importing[index]?.id ?? randomUUID(),
          loading: true,
          metadata: { name },
        }));
        renderList();
      } else if (data.type === 'progress') progress(data.step, data.status);
      else if (data.type === 'snapshot') {
        pendingFrame = data;
        simulationStatus = data.status;
        if (visual) stage.invalidate();
      } else if (data.type === 'motion') motionStream.frame(data);
      else if (data.type === 'model-ready') {
        robot = data.robot;
        simulation = data.simulation;
        elements?.ui.configureSimulation(data.simulation);
        updatePlayback();
      } else if (data.type === 'playback') {
        if ((data.sequence ?? 0) !== sequence) return;
        playback = data;
        syncAudio();
        updatePlayback();
        if (data.finished && cycling) advancePlaylist();
      } else if (data.type === 'playback-error') {
        motionStream.release();
        onError(data.message);
      } else if (data.type === 'validation-progress')
        reportProgress?.(msg.studio.validating(data.time.toFixed(1), data.duration.toFixed(1)));
    },
    error: (error) => {
      if (!disposed) {
        motionStream.release();
        onError(error.message);
      }
    },
  });
  const ready = runtime.ready.then((data) => {
    presets = createPresetLoader(project.id, data.robot, runtime);
    restoreMotions(project, examples);
    project.write('robot.json', JSON.stringify(data.robot, null, 2), 'runtime');
    return data;
  });

  const selected = () => state.actions.find((a) => a.id === state.selected);
  const playbackAvailable = () => !!robot;
  const motionStream = createStudioControl({
    model: () => robot,
    send: runtime.send,
    onError,
    pause: stopPlayback,
    activate(real) {
      motionEpoch++;
      visual?.setEnvironmentGhosted(real);
      sidebar?.backend();
      topbar?.environment(real);
      updatePlayback();
    },
  });

  function setBusy(value) {
    busy = value;
    renderList();
    renderPlayer();
  }
  function status() {
    return {
      backend: motionStream.tracking ? 'real' : 'sim',
      busy,
      ready: !!robot && !disposed,
      robot: robot?.id,
      joints: robot?.joint_names,
      simulation: simulationStatus,
    };
  }
  const bridge = {
    openConnection: () => motionStream.openConnection(),
    reset() {
      resetPlayback();
    },
    welcome: createMotionWelcome(() => state.actions),
    call: runtime.call,
    synthesize: speech.synthesize,
    scene: environment.scene,
    robot: () => robot,
    async load(id) {
      const action = state.actions.find((a) => a.id === id);
      if (!action) throw Error(msg.studio.invalidTarget);
      await ensureReady(action, true);
      const loaded = state.actions.find((a) => a.id === id);
      if (!loaded) throw Error(msg.studio.invalidTarget);
      return loaded;
    },
    async select(id, version) {
      const action = state.actions.find((a) => a.id === id);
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
        signal.throwIfAborted();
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
  const expanded = new Set();
  function renderRow(action, previous) {
    if (action.group) {
      const { group, items } = action;
      const button = previous ?? document.createElement('button');
      button.type = 'button';
      button.className = 'catalog-item studio-group';
      button.dataset.group = group;
      const open = expanded.has(group);
      button.setAttribute('aria-expanded', String(open));
      const count = inPlaylist() ? items.filter((item) => state.playlist.includes(item.id)).length : 0;
      const total = count ? `${count} / ${items.length}` : items.length;
      button.innerHTML = `${icon(open ? 'down' : 'right', 16)}${msg.studio.groups[group]}<span>${total}</span>`;
      return button;
    }
    const row = previous ?? document.createElement('div');
    const order = state.playlist.indexOf(action.id);
    const active = inPlaylist() ? order >= 0 : state.selected === action.id;
    const number = inPlaylist()
      ? `<span class="studio-playlist-index">${order < 0 ? '' : order + 1}</span>`
      : '';
    if (!previous) {
      row.className = 'studio-action-row';
      row.innerHTML = `<button type="button" class="studio-play">${icon('play', 19)}</button><button type="button" class="catalog-item studio-action"></button>`;
    }
    const [play, item] = row.children;
    const loading = !!action.loading;
    play.hidden = inPlaylist();
    play.disabled = loading;
    const label = msg.playback.play(action.metadata.name);
    if (play.title !== label) {
      play.title = label;
      play.setAttribute('aria-label', label);
    }
    const badges = loading
      ? `<span class="studio-import-status" role="status">${msg.studio.importing}</span>`
      : motionBadges(action);
    const content = `${number}<span class="catalog-label" translate="${action.readonly ? 'yes' : 'no'}">${escape(action.metadata.name)}</span>${badges}`;
    if (item.content !== content) {
      item.innerHTML = content;
      item.content = content;
    }
    if (inPlaylist() || action.readonly || loading) {
      while (item.nextElementSibling) item.nextElementSibling.remove();
    }
    if (loading) {
      item.disabled = true;
      item.setAttribute('aria-busy', 'true');
      return row;
    }
    if (item.disabled) {
      item.disabled = false;
      item.removeAttribute('aria-busy');
      if (!motion.reduced()) item.animate([{ opacity: 0.65 }, { opacity: 1 }], motion.panel);
    }
    if (!item.dataset.motion) item.dataset.motion = action.id;
    item.classList.toggle('active', active);
    if (inPlaylist() && order === queueIndex) item.setAttribute('aria-current', 'true');
    else item.removeAttribute('aria-current');
    setPressed(item, active);
    if (!inPlaylist() && !action.readonly) {
      if (!item.nextElementSibling) {
        item.insertAdjacentHTML(
          'afterend',
          `<button type="button" class="studio-icon studio-danger">${glyph(Delete, 15)}</button><button type="button" class="studio-share">${glyph(Share, 17)}</button>`,
        );
      }
      const [, , remove, save] = row.children;
      remove.dataset.deleteMotion = action.id;
      save.dataset.exportMotion = action.id;
      remove.title = msg.common.delete(action.metadata.name);
      save.title = msg.studio.export + ' · ' + action.metadata.name;
      for (const control of [remove, save]) {
        control.setAttribute('aria-label', control.title);
        control.disabled = busy;
      }
    }
    return row;
  }
  function refreshRow(action) {
    const row = actionRows.get(action?.id);
    if (row) renderRow(action, row);
  }
  function renderList() {
    if (!elements) return;
    elements.updateDraft?.();
    const list = elements.library.querySelector('.studio-actions');
    const rows = importing.toReversed();
    for (const [group, items] of Map.groupBy(state.actions, (action) => action.example?.group)) {
      if (group) rows.push({ group, items });
      if (!group || expanded.has(group)) rows.push(...items);
    }
    updateKeyedList(list, actionRows, rows, (row) => row.group ?? row.id, renderRow);
    elements.library.querySelector('.studio-library-buttons').hidden = inPlaylist();
    const playlist = elements.library.querySelector('[data-studio="playlist"]');
    setPressed(playlist, inPlaylist());
    playlist.title = inPlaylist() ? msg.studio.exitPlaylist : msg.studio.playlistHint;
    elements.library.querySelector('[data-studio="clear-list"]').hidden =
      !inPlaylist() || !state.playlist.length;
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
    } catch (error) {
      if (!disposed) onError(error.message);
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  function togglePlaylist() {
    selection++;
    state.panel = inPlaylist() ? 'none' : 'playlist';
    if (cycling) state.selected = activeClip?.id;
    if (playback.playing) stopPlayback();
    cycling = false;
    renderList();
    renderPlayer();
  }
  let playlistEdits = Promise.resolve();
  function editPlaylist(id) {
    const action = state.actions.find((a) => a.id === id);
    const ticket = selection;
    const ready = ensureReady(action);
    playlistEdits = playlistEdits.then(async () => {
      if (!(await ready) || disposed || !inPlaylist() || ticket !== selection) return;
      const index = state.playlist.indexOf(id);
      if (index < 0) state.playlist.push(id);
      else removeFromQueue(index);
      renderList();
      renderPlayer();
      actionRows.get(id)?.querySelector('.studio-action').focus({ preventScroll: true });
    });
  }
  function removeFromQueue(index) {
    if (index < 0) return;
    if (cycling && index === queueIndex) {
      cycling = false;
      stopPlayback();
    }
    state.playlist.splice(index, 1);
    if (index < queueIndex) queueIndex--;
    if (queueIndex >= state.playlist.length) queueIndex = 0;
    if (!state.playlist.length) cycling = false;
  }
  function advancePlaylist() {
    if (!playbackAvailable() || !state.playlist.length || !inPlaylist()) return;
    const previous = currentMotion();
    queueIndex = (queueIndex + 1) % state.playlist.length;
    refreshRow(previous);
    refreshRow(currentMotion());
    renderPlayer();
    playMotion(state.playlist[queueIndex], true);
  }
  function resetPlayback() {
    playback = { time: 0, playing: false };
    syncAudio();
    updatePlayback();
    motionStream.run('reset', { sequence: ++sequence });
  }
  function stopPlayback() {
    motionStream.release();
    playback = { ...playback, playing: false, advancing: false };
    syncAudio();
    updatePlayback();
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
      if (action.example && !project.files.has(motionPath(action.id)))
        saveMotion(project, action, 'runtime', false);
      return true;
    }
    action.loading = true;
    refreshRow(action);
    try {
      if (action.example) {
        await presets.load(action);
        if (!disposed && state.actions.includes(action))
          saveMotion(project, action, 'runtime', !project.state.changes.has(motionPath(action.id)));
      } else {
        const loaded = await rebuild(action, project, runtime, lifecycle.signal);
        if (!disposed) saveMotion(project, loaded, 'retarget');
      }
      return !disposed && state.actions.some((item) => item.id === action.id);
    } catch (error) {
      if (propagate) throw error;
      if (!disposed) onError(msg.studio.exampleFailed(action.metadata.name, error.message));
      return false;
    } finally {
      delete action.loading;
      if (!disposed) refreshRow(state.actions.find((item) => item.id === action.id));
    }
  }
  async function openAction(id, autoplay = false) {
    const ticket = ++selection,
      epoch = motionEpoch;
    if (id === state.selected && !autoplay) return;
    if (activeClip && playback.playing && activeClip.id !== id) stopPlayback();
    const action = state.actions.find((a) => a.id === id);
    if (!action || !(await ensureReady(action)) || ticket !== selection) return;
    const previous = selected();
    state.selected = id;
    if (autoplay && epoch === motionEpoch) playMotion(id, true);
    const group = action.example?.group;
    if (group && !expanded.has(group)) {
      expanded.add(group);
      renderList();
    } else {
      refreshRow(previous);
      refreshRow(selected());
      elements.updateDraft();
    }
    renderPlayer();
  }
  const matchesPlayback = (clip, playlist = inPlaylist()) =>
    clip && activeClip === clip && cycling === playlist;
  function syncAudio() {
    if (!playback.track) {
      activeClip = null;
      cycling = false;
    }
    audio.sync(playback, activeClip);
  }
  function updatePlayback() {
    if (!topbar) return;
    const available = playbackAvailable();
    const action = currentMotion(),
      matches = matchesPlayback(action);
    topbar.frame({ time: matches ? playback.time : null }, matches ? speed : undefined);
    if (!player.controls) return;
    const time = matches ? playback.time : 0,
      playing = matches && playback.playing;
    player.controls.state(
      inPlaylist() ? msg.studio.playlist : msg.studio.motion,
      playing,
      matches && !playing && time >= action.report.metrics.duration,
      !available,
    );
    player.position(time, playing, matches ? audio.time(playback) : time);
    const { loop } = player.controls;
    if (loop && action) {
      setPressed(loop, loopEnabled(action));
      if (loop.disabled !== !available) loop.disabled = !available;
    }
  }
  function playMotion(id, restart = false) {
    const clip = state.actions.find((action) => action.id === id);
    if (!clip?.positions || !playbackAvailable()) return;
    const same = matchesPlayback(clip);
    if (!restart && same && playback.playing) {
      stopPlayback();
    } else {
      const time = !restart && same && playback.time < clip.report.metrics.duration ? playback.time : 0;
      requestPosition(clip, 'play', time);
    }
  }
  function requestPosition(clip, type, time) {
    const track = trackFor(clip);
    activeClip = clip;
    cycling = inPlaylist();
    playback = { track, time, playing: type === 'play' };
    audio.cue(track, clip, time);
    updatePlayback();
    motionStream.run(type, {
      track,
      positions: clip.positions,
      loop: !cycling && loopEnabled(clip),
      continuous: clip.loop,
      audioClock: !!clip.music && !!clip.mix && !motionStream.tracking,
      time,
      sequence: ++sequence,
    });
  }
  async function exportMotion(action) {
    if (!action || busy) return;
    setBusy(true);
    try {
      if (!(await ensureReady(action, true))) return;
      const { id, metadata, source, npz, audio } = state.actions.find((item) => item.id === action.id);
      const bytes = await runtime.call('export', [{ id, metadata, source, npz, audio }]);
      if (!disposed) download(metadata.name + '.zip', bytes);
    } catch (error) {
      onError(error.message);
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  function mount(panels) {
    elements = panels;
    elements.ui.configureSimulation(simulation);
    mountStudioPanels(elements, 'D01_motion_generation', page.intro);
    elements.library = insertStudioLibrary(
      elements.interaction,
      msg.studio.motions,
      `${edgeViewport('edge-composite library-viewport', '<div class="catalog-items studio-actions"></div>', { blur: false })}<div class="studio-library-buttons">${button('import', msg.studio.import, Import, 'studio-import-button')}${button('new', msg.studio.newMotion, FileEditing, 'primary')}</div>`,
      `<div class="studio-heading-actions">${button('clear-list', msg.studio.clearPlaylist, Delete, 'studio-icon')}${button('playlist', msg.studio.playlist, List, 'studio-playlist-button')}</div>`,
    );
    player = createMotionPlayer(elements.detail.parentElement);

    elements.library.id = 'motion-library';
    topbar = createTopbar({
      interaction: elements.interaction,
      resetScene() {
        resetPlayback();
      },
    });
    motionStream.mount(elements.interaction, topbar);
    sidebar = mountWorkspace({ panels: elements, project, stage, runtime, status, motion: bridge, onError });
    releasePanelEdges = observeScrollEdges(
      elements.library.querySelector('.studio-actions'),
      elements.library.querySelector('header'),
    );
    const regenerateButton = document.createElement('div');
    regenerateButton.innerHTML = button('regenerate', msg.studio.regenerate, Refresh, 'studio-regenerate');
    const apply = regenerateButton.firstElementChild;
    elements.library.querySelector('.studio-library-buttons').prepend(apply);
    function updateDraft() {
      const action = selected();
      apply.hidden =
        !action ||
        project.files.get(motionPath(action.id)) == null ||
        (project.files.get(motionPath(action.id)) === action.source &&
          project.files.get(folder(action.id) + 'song.music.js') === action.music?.meta.source);
      apply.disabled = busy;
    }
    elements.updateDraft = updateDraft;
    const unsubscribe = project.subscribe((changes, origin) => {
      if (origin === 'runtime') return updateDraft();
      const affected = new Set();
      for (const path of changes.keys()) {
        const id = /^actions\/([^/]+)\/(?:motion|metadata)\.json$/.exec(path)?.[1];
        if (id) affected.add(id);
      }
      for (const id of affected) {
        const index = state.actions.findIndex((action) => action.id === id);
        const current = state.actions[index];
        const record = motionRecord(project, id);
        if (!record) {
          if (
            !current ||
            current.example ||
            (project.files.has(motionPath(id)) && project.files.has(folder(id) + 'metadata.json'))
          )
            continue;
          if (activeClip?.id === id) stopPlayback();
          removeFromQueue(state.playlist.indexOf(id));
          if (state.selected === id) state.selected = null;
          const preset = examples.find((item) => item.id === id);
          state.actions.splice(index, 1, ...(preset ? [preset] : []));
        } else if (!current) state.actions.unshift(record);
        else if (!current.example) {
          const { name, version } = record.metadata;
          if (current.metadata.name !== name || current.metadata.version !== version) {
            current.metadata = { ...current.metadata, name, version };
          }
        }
      }
      if (affected.size) {
        renderList();
        renderPlayer();
      } else updateDraft();
    });
    lifecycle.signal.addEventListener('abort', unsubscribe, { once: true });
    renderList();
    renderPlayer();
    const click = async (event) => {
      if (event.target.closest('.demo-toggle')) {
        playMotion(currentMotion()?.id);
        return;
      }
      const save = event.target.closest('[data-export-motion]');
      if (save) return exportMotion(state.actions.find((item) => item.id === save.dataset.exportMotion));
      const deletion = event.target.closest('[data-delete-motion]');
      if (deletion && !busy) {
        const id = deletion.dataset.deleteMotion;
        if (state.actions.find((a) => a.id === id)?.readonly) return;
        if (project.occupied('actions/' + id)) project.move('actions/' + id);
        return;
      }
      const group = event.target.closest('.studio-group')?.dataset.group;
      if (group) {
        if (expanded.has(group)) expanded.delete(group);
        else expanded.add(group);
        renderList();
        return;
      }
      const play = event.target.closest('.studio-play');
      if (play && playbackAvailable()) {
        await openAction(play.nextElementSibling.dataset.motion, true);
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
        if (inPlaylist()) {
          cycling = false;
          state.panel = 'none';
        }
        renderList();
        renderPlayer();
      } else if (action === 'source') showSource(selected());
      else if (action === 'mute') {
        audio.muted = !audio.muted;
        event.target.closest('[data-studio]').outerHTML = soundButton(audio.muted);
      } else if (action === 'loop') {
        const clip = selected(),
          loop = !loopEnabled(clip);
        loopOverrides.set(clip, loop);
        if (matchesPlayback(clip)) runtime.send('loop', { track: trackFor(clip), loop });
        updatePlayback();
      } else if (action === 'next') advancePlaylist();
      else if (action === 'clear-list') {
        selection++;
        if (cycling) stopPlayback();
        cycling = false;
        state.playlist = [];
        queueIndex = 0;
        renderList();
        renderPlayer();
      } else if (action === 'new') sidebar.showAgent(true);
      else if (action === 'export') await exportMotion(selected());
      else if (action === 'import' && !busy) pick();
    };
    player.panel.onclick = elements.library.onclick = click;
    player.panel.oninput = ({ target }) => {
      if (target.matches('.demo-seek') && playbackAvailable()) {
        const action = currentMotion();
        if (action?.positions) requestPosition(action, 'seek', target.valueAsNumber);
      }
    };
    const pick = zipImport(
      elements.library,
      async (file) => {
        if (file.size > 16 * 1024 * 1024) {
          onError(msg.studio.size);
          return;
        }
        selection++;
        importing = [
          { id: randomUUID(), loading: true, metadata: { name: file.name.replace(/\.zip$/i, '') } },
        ];
        elements.library.querySelector('.studio-actions').scrollTop = 0;
        setBusy(true);
        try {
          const records = await runtime.call('import', new Uint8Array(await file.arrayBuffer()));
          if (disposed) return;
          for (const [index, record] of records.entries()) {
            const source = formatDirect(JSON.parse(record.source));
            const action = commitMotion({
              newId: importing[index].id,
              source,
              result: record,
              name: uniqueName(record.metadata.name),
            });
            saveMotion(project, action, 'user');
            state.selected = action.id;
          }
          stopPlayback();
        } catch (error) {
          const reason = error.message.match(/(?:^|\n)ValueError: ([^\n]+)/)?.[1];
          if (!disposed) onError(reason || msg.common.badMotion);
        } finally {
          importing = [];
          if (!disposed) setBusy(false);
        }
      },
      onError,
      () => busy || inPlaylist() || disposed,
    );
  }
  return {
    ready,
    mount,
    suspendMotion: motionStream.suspend,
    attach(model) {
      visual = model;
      visual.setEnvironmentGhosted(motionStream.tracking);
      stage.setTick(() => {
        if (!pendingFrame) return;
        const { idle, animating, status } = pendingFrame;
        if (animating) {
          const clock = playback.audioClock && playback.advancing;
          runtime.send('next-frame', clock ? { sequence, time: audio.time(playback) } : undefined);
        }
        visual.update(pendingFrame);
        pendingFrame = null;
        if (!idle) speed = elements.ui.observeSimulation(status);
      });
    },
    resetScene() {
      resetPlayback();
    },
    dispose({ preserveUI = false } = {}) {
      disposed = true;
      sidebar?.freeze();
      lifecycle.abort();
      topbar?.dispose();
      audio.dispose();
      speech.dispose();
      presets?.dispose();
      motionStream.dispose();
      visual?.setEnvironmentGhosted(false);
      runtime.dispose();
      state.actions = [];
      releasePanelEdges?.();
      const release = () => {
        sidebar?.dispose();
        player?.dispose();
        elements?.library.remove();
      };
      if (preserveUI) return release;
      release();
    },
  };
}
