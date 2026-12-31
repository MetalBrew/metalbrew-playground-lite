import '../../notebook/style.css';
import { createStudioRuntime } from '../D01_motion_generation/studio/runtime.js';
import { openWorkspace } from '../../workspace/store.js';
import { mountWorkspace } from '../../authoring/workspace.js';
import { mountPanel } from '../../create/panel.js';
import { createTopbar } from '../../ui/topbar.js';
import { openSettings } from '../../ui/settings.js';
import { ask } from '../../ui/prompt.js';
import { t } from '../../workshop/common.js';
import { loadAPI, loadLive, modelConfigured } from '../../authoring/api-config.js';
import { randomUUID } from '../../authoring/uuid.js';
import { welcome } from './welcome.js';
import { view } from './view.js';
import { dialogue } from './dialogue.js';
import { harness } from './harness.js';
import { liveSession } from './live.js';
import { libraryBase, projects, loadProject, seed } from './projects.js';
import { sceneScripts } from './scripts.js';
import { decorate } from './decor.js';

export function createStudio({ stage, environment, generation, resource, progress, onError }) {
  const project = openWorkspace('D04_roleplay', libraryBase());
  const lifetime = new AbortController();
  let robot,
    simulation,
    visual,
    frame,
    panels,
    sidebar,
    bar,
    ui,
    panel,
    current,
    decor,
    scripts,
    engine,
    chat,
    live;
  let paused = false,
    connection = '',
    camera = false,
    busy = 0,
    epoch = 0,
    dirty = false,
    time = 0,
    last,
    waiting = false;
  const status = () => ({
    backend: 'sim',
    ready: !!robot && !lifetime.signal.aborted,
    busy: false,
    robot: robot?.id,
    joints: robot?.joint_names,
    selected: current?.id,
  });
  const handlers = {
    message(data) {
      if (data.type === 'progress') progress(data.step, data.status);
      if (data.type === 'download') resource(data);
      if (data.type === 'environment') panels?.ui.configurePython(data.packages ? data : null);
      if (data.type === 'snapshot') {
        frame = data;
        waiting = false;
        if (visual) stage.invalidate();
      }
    },
    error: (error) => onError(error.message),
  };
  const runtime = createStudioRuntime(environment, generation, handlers);
  const ready = runtime.ready.then((data) => {
    ({ robot, simulation } = data);
    project.write('robot.json', JSON.stringify(robot, null, 2), 'runtime');
    scripts = sceneScripts(environment, generation, handlers, robot);
  });
  function refresh() {
    ui.show({ paused, connection, camera, busy, looping: current?.mixer.looping });
    panel?.sync();
  }
  function warn(error) {
    if (error.name !== 'AbortError') ui.line('error')(error.message);
  }
  function stopVoice() {
    live?.close();
    live = null;
    chat?.stop();
    connection = '';
    camera = false;
  }
  function stop() {
    epoch++;
    engine?.cancel();
    stopVoice();
    busy = 0;
  }
  function voice() {
    if (live) {
      pause();
      return;
    }
    if (!loadLive().apiKey) return openSettings('models', 'live');
    if (!modelConfigured(loadAPI())) return openSettings('models');
    if (!current) return;
    paused = false;
    last = undefined;
    stage.invalidate();
    try {
      live = liveSession({
        config: loadLive(),
        role: { ...current.role, state: engine.state },
        history: chat.history,
        audio: ui.audio,
        video: ui.video,
        receive: chat.receive,
        update(value, active) {
          connection = value;
          camera = active;
          refresh();
        },
        error(e) {
          stop();
          warn(e);
          refresh();
        },
      });
    } catch (e) {
      stop();
      warn(e);
      refresh();
    }
  }
  async function task(fn) {
    const token = epoch;
    busy++;
    refresh();
    try {
      return await fn();
    } catch (e) {
      if (token === epoch) warn(e);
      throw e;
    } finally {
      if (token === epoch) {
        busy--;
        refresh();
      }
    }
  }
  function delegate(id, history, expressionOnly) {
    const token = epoch;
    if (expressionOnly) {
      engine.respond(history, true).catch((e) => {
        if (token === epoch) warn(e);
      });
      return;
    }
    task(async () => {
      const reply = await engine.respond(history, false);
      if (token !== epoch) return;
      if (reply && connection === 'connected') live.append(reply, id, true);
    }).catch(() => {
      if (token === epoch) live?.append('The request failed. Do not report success.', id);
    });
  }
  function send(text) {
    if (connection !== 'connected' || !live?.type(text)) return false;
    chat.add('user', text);
    return true;
  }
  function pause() {
    if (!live) {
      if (current?.mixer.looping.length) {
        current.mixer.play([]);
        refresh();
      }
      return;
    }
    paused = connection === 'connected' || chat.history.length > 0;
    stop();
    refresh();
  }
  function mountDecor() {
    decor?.dispose();
    if (!visual || !current) return;
    decor = decorate(visual, current.role.scene, current.role.set);
    decor.update(engine.state);
  }
  function activate(next) {
    stop();
    panel?.destroy();
    panel = null;
    scripts.dispose();
    current = next;
    project.state.view.role = next.id;
    paused = dirty = false;
    time = 0;
    last = undefined;
    const { role, mixer } = next;
    chat = dialogue({
      line: ui.line,
      delegate,
      speech: (active) => engine.speech(active),
      acknowledge: (id) => live?.append('', id),
      missing: (id) => live?.append('No new request available. No scene changes.', id),
    });
    engine = harness({
      role,
      mixer,
      scripts,
      ask,
      model: ui.model,
      trace: ui.trace,
      changed(state) {
        decor?.update(state);
        panel?.sync();
        live?.append('Scene update: ' + JSON.stringify(state));
        stage.invalidate();
      },
    });
    ui.list(projects(project.files), next.id, false);
    ui.project(next);
    mountDecor();
    const home = ui.kiosk;
    home.replaceChildren();
    if (role.panel) {
      panel = mountPanel(
        home,
        {
          project,
          status: () => ({ ...status(), busy: !!busy }),
          rolePanel: {
            root: 'roles/' + next.id + '/',
            state: () => engine.state,
            invoke(name, args) {
              if (busy || !Object.hasOwn(role.tools, name))
                throw Error(t('当前操作不可用', 'Action unavailable'));
              return task(() => engine.invoke(name, args));
            },
          },
        },
        role.panel,
      );
    }
    refresh();
    stage.invalidate();
  }
  function manage({ action, id = current?.id, name, persona }, origin = 'agent') {
    if (action === 'list') return { active: current?.id, roles: Object.fromEntries(projects(project.files)) };
    if (action === 'create') {
      if (!id || project.occupied('roles/' + id)) throw Error('Role exists');
      project.apply(seed(id, name, persona), origin);
    }
    const next = loadProject(project.files, id, robot);
    if (action !== 'validate') {
      activate(next);
      if (origin === 'agent' && action === 'open') sidebar.showLibrary();
    }
    return {
      id,
      root: 'roles/' + id,
      actions: Object.keys(next.role.actions),
      tools: Object.keys(next.role.tools),
    };
  }
  function open(id) {
    try {
      if (current?.id !== id || dirty) manage({ action: 'open', id }, 'user');
      sidebar.showLibrary();
    } catch (e) {
      ui.list(projects(project.files), current?.id, true);
      onError(e.message);
    }
  }
  function reset() {
    if (!current) return;
    try {
      activate(loadProject(project.files, current.id, robot));
    } catch (e) {
      pause();
      onError(e.message);
    }
  }
  async function create() {
    const name = await ask(
      t('角色名称', 'Character name'),
      t('新项目包含可编辑的基础动作。', 'New projects include editable gestures.'),
      t('创建', 'Create'),
      { initial: '', signal: lifetime.signal },
    );
    if (!name?.trim() || lifetime.signal.aborted) return;
    manage(
      {
        action: 'create',
        id: 'role-' + randomUUID().slice(0, 8),
        name,
        persona: t('你是', 'You are ') + name,
      },
      'user',
    );
    sidebar.showLibrary();
  }
  async function editProject(id, action) {
    const root = 'roles/' + id;
    const name = projects(project.files).get(id);
    const signal = lifetime.signal;
    try {
      if (action === 'remove') {
        if (!(await ask(t('删除角色', 'Delete character'), name, t('删除', 'Delete'), { signal }))) return;
        project.move(root);
        return;
      }
      const copy = action === 'duplicate';
      const title = copy ? t('创建副本', 'Duplicate character') : t('重命名', 'Rename character');
      const label = await ask(title, '', t('保存', 'Save'), {
        initial: name + (copy ? t(' 副本', ' copy') : ''),
        signal,
      });
      if (!label) return;
      const next = copy ? 'role-' + randomUUID().slice(0, 8) : id;
      const updates = new Map();
      if (copy)
        for (const [path, value] of project.files) {
          if (path.startsWith(root + '/')) updates.set('roles/' + next + path.slice(root.length), value);
        }
      const data = JSON.parse(project.files.get(root + '/role.json'));
      updates.set('roles/' + next + '/role.json', JSON.stringify({ ...data, name: label }, null, 2));
      project.apply(updates);
      if (copy) open(next);
      else if (id === current?.id) activate(loadProject(project.files, id, robot));
    } catch (e) {
      onError(e.message);
    }
  }
  function mount(elements) {
    panels = elements;
    const { interaction } = elements;

    ui = view(elements, {
      voice,
      send,
      reset,
      open,
      create,
      back: () => sidebar.showHome(),
      camera: () => live?.camera().catch(warn),
      gesture(id) {
        const stop = current.mixer.looping.includes(id);
        const args = stop ? { sequence: [] } : { sequence: [[id]], loop: !!current.role.actions[id].loop };
        task(() => engine.invoke('gesture', args)).catch(() => {});
      },
      edit: (id = current.id) => sidebar.reveal('roles/' + id + '/role.json'),
      agent: () => sidebar.showAgent(true),
      duplicate: (id) => editProject(id, 'duplicate'),
      rename: (id) => editProject(id, 'rename'),
      remove: (id) => editProject(id, 'remove'),
    });
    bar = createTopbar({ interaction, resetScene: reset });
    sidebar = mountWorkspace({
      panels: elements,
      project,
      stage,
      runtime,
      status,
      role: { manage, reset, pause, welcome, title: t('角色项目', 'Projects') },
      onError,
    });
    const unsubscribe = project.subscribe((changes) => {
      const paths = [...changes.keys()];
      if (paths.some((p) => p.startsWith('roles/' + current?.id + '/'))) dirty = true;
      if (!paths.some((p) => p.startsWith('roles/'))) return;
      const entries = projects(project.files);
      if (current && !entries.has(current.id)) {
        stop();
        panel?.destroy();
        panel = null;
        decor?.dispose();
        decor = null;
        current = null;
        scripts.dispose();
        paused = dirty = false;
        refresh();
        stage.invalidate();
        sidebar.showHome();
        for (const id of entries.keys()) {
          try {
            activate(loadProject(project.files, id, robot));
            break;
          } catch {}
        }
      }
      ui.list(entries, current?.id, dirty);
    });
    lifetime.signal.addEventListener('abort', unsubscribe, { once: true });
    const ids = projects(project.files);
    ui.list(ids, null, false);
    const preferred = project.state.view.role;
    for (const id of new Set([...(ids.has(preferred) ? [preferred] : []), ...ids.keys()])) {
      try {
        activate(loadProject(project.files, id, robot));
        break;
      } catch (e) {
        onError(e.message);
      }
    }
    sidebar.showHome();
    window.addEventListener('pagehide', pause, { signal: lifetime.signal });
  }
  function attach(model) {
    visual = model;
    stage.setCamera({ position: [2.55, 1.32, 0.16], target: [0, 1.05, 0] });
    panels.ui.configureSimulation(simulation, model.customRendering);
    mountDecor();
    stage.setTick(() => {
      if (frame) {
        visual.update(frame);
        frame = null;
      }
      if (!current || waiting) return;
      const now = performance.now();
      const dt = last === undefined ? 0 : Math.min(0.1, (now - last) / 1000);
      time += dt;
      last = now;
      decor?.tick?.(time, dt);
      bar.frame({ time }, 1);
      waiting = true;
      runtime.send('studio-pose', { pose: current.mixer.step(dt), time });
    });
  }
  return {
    ready,
    mount,
    attach,
    resetScene: reset,
    dispose({ preserveUI = false } = {}) {
      lifetime.abort();
      stop();
      sidebar?.freeze();
      panel?.destroy();
      decor?.dispose();
      scripts?.dispose();
      runtime.dispose();
      bar?.dispose();
      const release = () => {
        sidebar?.dispose();
        ui?.dispose();
      };
      if (preserveUI) return release;
      release();
    },
  };
}
