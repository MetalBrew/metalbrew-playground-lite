import Download from '@icon-park/svg/es/icons/Download';
import { msg } from '../locales/index.js';
import { createExecution } from '../create/session.js';
import { createPermission } from '../create/permission.js';
import { createSidebar } from '../create/sidebar.js';
import { button, element } from '../ui/controls.js';
import { downloadWorkspace } from '../workspace/store.js';

export function motionExecution(project, runtime, status, onError) {
  const execution = createExecution(project, onError);
  const permission = createPermission(
    () => false,
    () => {},
  );
  async function runCode(source, name, owner) {
    if (execution.owner || status().busy) throw Error(msg.studio.busy);
    const { changes, done } = execution.begin(owner, name);
    try {
      const result = await runtime.call('python', {
        source,
        changes,
        files: project.files,
        path: project.files.has(name) ? name : undefined,
      });
      execution.receive({ type: 'files', changes: result.changes });
      execution.receive({ content: { text: result.output, name: result.success ? 'stdout' : 'stderr' } });
      execution.finish(result.success);
    } catch (error) {
      execution.receive({ content: { text: error.message, name: 'stderr' } });
      execution.finish(false, error.message);
    }
    return done;
  }
  return { execution, permission, runCode };
}

export function mountWorkspace({ panels, project, stage, runtime, status, motion, role, onError }) {
  const { detail } = panels;
  detail.classList.add('notebook-window');
  const toolbar = element('header', 'notebook-toolbar');
  const exportNotebook = () => undefined;
  toolbar.append(
    button(
      msg.createMode.exportWorkspace,
      Download,
      () => downloadWorkspace(project, exportNotebook),
      msg.createMode.exportWorkspace,
    ),
  );
  toolbar.append(element('span', 'notebook-running-label'));
  detail.replaceChildren(toolbar, element('div', 'cr-document-scroll'));
  const { execution, permission, runCode } = motionExecution(project, runtime, status, onError);
  return createSidebar({
    ...panels,
    home: panels.interaction,
    project,
    stage,
    permission,
    execution,
    exportNotebook,
    editors: new Map(),
    runCode,
    motion,
    role,
    leaveLibrary: role?.pause,
    openConnection: motion?.openConnection,
    resetScene: (role ?? motion).reset,
    status: () => ({
      ...status(),
      permission: permission.mode,
      runtime: role ? 'Roleplay studio · SIM only. Use role_project and the roleplay skill. No RUA or real devices.' : 'Motion studio · Python + NumPy, no robot SDK. Playback via UI only.',
    }),
    stop() {
      toolbar.querySelector('.notebook-running-label').textContent = '';
      runtime.cancel();
    },
  });
}
