import { createExecution } from '../create/session.js';
import { createRuaWorker } from '../create/rua/harness.js';
import { createPermission } from '../create/permission.js';
import { randomUUID } from '../authoring/uuid.js';
import { sourceText } from '../workspace/store.js';
import { msg } from '../locales/index.js';

export function agentTasks({
  project,
  send,
  confirm,
  devices,
  notebook,
  hasCellDirective,
  report,
  release,
  changed,
}) {
  const tasks = new Map(),
    signals = new WeakMap();
  let permissions = new WeakMap();
  let draft;
  function allocate() {
    return {
      id: randomUUID(),
      interrupt: globalThis.crossOriginIsolated ? new Uint8Array(new SharedArrayBuffer(1)) : null,
    };
  }
  function prepare({ id, interrupt }, binding) {
    send('prepare-rua', { session: id, target: binding.id, interrupt: interrupt?.buffer });
  }
  function keepRua(binding, worker) {
    draft = { ...allocate(), binding, worker, submitted: false };
    worker.onerror = worker.onmessage = () => {
      if (draft?.worker === worker) warmRua();
    };
  }
  function warmRua(binding) {
    if (draft && draft.binding !== binding) {
      draft.worker.terminate();
      if (draft.submitted) send('end-task', { session: draft.id });
      draft = undefined;
    }
    if (!binding || draft?.submitted) return;
    if (!draft) keepRua(binding, createRuaWorker());
    prepare(draft, binding);
    draft.submitted = true;
  }
  function permissionFor(chat) {
    if (!permissions.has(chat))
      permissions.set(
        chat,
        createPermission(confirm, () => {
          for (const task of tasks.values()) {
            if (task.chat === chat && (task.execution.owner || chat.robots?.size))
              task.interruptControl('REAL control permission changed');
          }
        }),
      );
    return permissions.get(chat);
  }
  function end(signal) {
    const task = signals.get(signal);
    if (!task) return;
    signals.delete(signal);
    task.permission.end();
    task.worker?.terminate();
    task.execution.finish(false, 'Interrupted');
    task.execution.dispose();
    if (task.interrupt) task.interrupt[0] = 2;
    release(task.id);
    tasks.delete(task.id);
    changed?.();
    if (task.submitted) send('end-task', { session: task.id });
  }
  function begin(signal, chat, live) {
    const prepared = draft && draft.binding === chat.binding;
    const { id, interrupt, worker, submitted = false } = prepared ? draft : allocate();
    if (prepared) draft = undefined;
    const permission = permissionFor(chat);
    const execution = createExecution(project, report, chat.binding ? 'rua' : 'agent');
    const task = {
      id,
      signal,
      chat,
      execution,
      permission,
      interrupt,
      worker,
      interruptControl(reason, event) {
        if (chat.binding)
          return event === 'command-rejected' ? interruptRua(reason) : chat.task?.stop(reason);
        const error = 'Robot control ended: ' + reason;
        permission.end();
        if (execution.owner) stop(error);
        else send('release-control', { session: id });
        release(id);
        if (!execution.owner || (execution.job && !execution.job.result)) chat.task?.controlError(error);
      },
      submitted,
      selected: chat.binding?.id ?? live.status().selected,
    };
    tasks.set(id, task);
    signals.set(signal, task);
    function interruptRua(reason) {
      if (execution.owner !== 'rua') return reason && chat.task?.controlError(reason);
      execution.cancel(reason);
      permission.end();
      release(id, true);
      send('interrupt-rua', { session: id });
    }
    function stop(reason) {
      if (!execution.owner) return;
      execution.cancel(reason);
      if (interrupt) interrupt[0] = 2;
      send('stop', { session: id });
    }
    function run({ cells, name, fast, restart, rua }) {
      signal.throwIfAborted();
      const state = live.status();
      if (!tasks.has(id) || !state.ready || execution.owner || (!rua && !cells?.length))
        throw Error(msg.studio.busy);
      const binding = chat.binding;
      if (
        binding &&
        (!rua ||
          binding.project !== project.id ||
          state.backend !== binding.backend ||
          !state.robots.some((r) => r.id === binding.id && r.identity === binding.identity))
      )
        throw Error(msg.createMode.ruaUnavailable);
      const target = binding?.id;
      const owner = target ? 'rua' : 'agent';
      const { changes, done } = execution.begin(owner, name);
      if (state.backend === 'real')
        permission.begin(
          owner,
          cells?.map((c) => c.source).join('\n\n') ?? '',
          devices().filter((d) => !target || d.id === target),
        );
      const files = !target && !task.mounted ? project.files : undefined;
      send('run', {
        session: id,
        selected: task.selected,
        target,
        rua,
        files,
        changes,
        cells,
        fast,
        restart,
        interrupt: interrupt?.buffer,
      });
      task.submitted = true;
      changed?.();
      return done;
    }
    function releaseForEdit() {
      signal.throwIfAborted();
      const state = live.status();
      if (state.backend !== 'sim' || state.busy || execution.owner || chat.binding || !tasks.has(id))
        throw Error('Requires idle SIM');
      const blockers = Object.entries(state.simulation?.robots ?? {})
        .filter(([robot, status]) => status.task && !chat.robots?.has(robot))
        .map(([robot, status]) => robot + ' (' + status.task + ')');
      if (blockers.length) throw Error('Requires idle SIM · ' + blockers.join(', '));
      for (const other of tasks.values()) {
        if (other !== task && (other.execution.owner || other.chat.robots?.size))
          throw Error('Requires idle SIM · another task is active');
      }
      if (!chat.robots?.size) return;
      send('release-control', { session: id });
      release(id);
    }
    const code = (c) => ({ id: c.id, source: sourceText(c.source) });
    return {
      execution,
      permission,
      stop,
      prepareRua() {
        signal.throwIfAborted();
        if (!task.submitted) prepare(task, chat.binding);
        task.submitted = true;
        const worker = task.worker;
        task.worker = undefined;
        return worker;
      },
      recycleRua(worker) {
        if (draft || !tasks.has(id)) return worker.terminate();
        keepRua(chat.binding, worker);
        worker.postMessage({ reset: true });
      },
      resetScene() {
        releaseForEdit();
        return live.resetScene();
      },
      lab(input) {
        if (input.action === 'apply' || input.action === 'reset') releaseForEdit();
        return live.lab(input);
      },
      async ruaSession(input, sender, userTask) {
        signal.throwIfAborted();
        if (!chat.binding && input.action === 'send' && live.status().backend === 'real') {
          const device = devices().find((d) => d.id === input.robot);
          if (!device) throw Error(msg.createMode.ruaUnavailable);
          const allowed =
            permission.mode === 'full' ||
            (permission.mode === 'ask' &&
              (await confirm(device.id + ' · ' + device.info.id, input.text, { op: 'rua_session' }, signal)));
          signal.throwIfAborted();
          if (!allowed || permission.mode === 'read') throw Error('REAL control permission required');
          if (!tasks.has(id) || live.status().backend !== 'real' || !devices().includes(device))
            throw Error(msg.createMode.ruaUnavailable);
        }
        return live.ruaSession(input, sender, userTask);
      },
      async selectRobot(backend, robot) {
        const result = await live.selectRobot(backend, robot, signal);
        task.selected = result.selected;
        return result;
      },
      status: () => ({ ...live.status(), busy: !!execution.owner, permission: permission.mode }),
      runAll() {
        const all = notebook().cells.filter((c) => c.cell_type === 'code');
        const cells = all.filter((c) => !hasCellDirective(c, 'skip_run_all')).map(code);
        return run({ cells, restart: cells.length === all.length });
      },
      runCell(cell) {
        return run({
          cells: notebook()
            .cells.filter((c) => c.id === cell)
            .map(code),
        });
      },
      runCode(source, name, owner, fast) {
        return run({ cells: [{ id: 'script', source }], name, fast });
      },
      interruptRua,
      ruaSensor(key, spec, revision, receive) {
        if (!tasks.has(id) || !chat.binding) return;
        task.sample = receive;
        send('rua-sensor', { session: id, key, spec, revision });
      },
      async rua(payload, binding) {
        if (!chat.binding || binding !== chat.binding) throw Error(msg.createMode.ruaUnavailable);
        const result = await run({ rua: payload, name: 'RUA' });
        if (!result.success || !result.reply) {
          const error = Error(result.reason || result.output || 'Robot operation interrupted');
          error.submitted = result.reply?.submitted;
          throw error;
        }
        return result.reply;
      },
    };
  }
  function receive(data) {
    const task = tasks.get(data.session);
    if (!task) return;
    if (data.type === 'rua-sample') return task.sample?.(data);
    if (data.type === 'finished') {
      if (data.mounted) task.mounted = true;
      task.execution.finish(
        data.success && !data.stopped,
        data.stopped ? 'Stopped' : data.reason,
        data.reply,
      );
      changed?.();
    } else if (data.type === 'output') task.execution.receive({ content: data });
    else task.execution.receive(data);
  }
  return {
    begin,
    end,
    receive,
    permissionFor,
    warmRua,
    get: (id) => tasks.get(id),
    get busy() {
      return [...tasks.values()].some((t) => t.execution.owner || t.chat.robots?.size);
    },
    dispose(clearPermissions = true) {
      warmRua();
      for (const task of tasks.values()) end(task.signal);
      if (clearPermissions) permissions = new WeakMap();
    },
  };
}
