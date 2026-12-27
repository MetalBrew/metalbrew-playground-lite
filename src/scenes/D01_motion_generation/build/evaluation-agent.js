import { randomUUID } from '../../../authoring/uuid.js';
import { mountAgent } from '../../../create/host.js';
import { runAgent } from '../../../create/agent.js';
import { createTools } from '../../../create/tools.js';
import { openWorkspace } from '../../../workspace/store.js';
import { chooseChat } from '../../../create/storage.js';
import { deliverMotion, studioState } from '../studio/store.js';
import { motionExecution } from '../../../authoring/workspace.js';
import { libraryBase } from '../studio/library.js';
import { saveMotion } from '../studio/workspace.js';

export async function evaluationAgent(id, robot, runtime, speech) {
  chooseChat(randomUUID(), id);
  const project = openWorkspace(id, libraryBase().set('robot.json', JSON.stringify(robot)));
  project.reset();
  const status = () => ({ ready: true, busy: false, backend: 'sim' });
  const motion = {
    call: runtime.call,
    robot: () => robot,
    synthesize: speech.synthesize,
    load(id) {
      const action = studioState.actions.find((a) => a.id === id);
      if (!action) throw Error('Missing motion');
      saveMotion(project, action, 'runtime', false);
      return action;
    },
    async deliver(input, signal) {
      const result = await runtime.call('compile', { source: input.source });
      if (!result.report.passed) return result.report;
      const action = await deliverMotion({ ...input, result }, runtime, signal);
      saveMotion(project, action, 'agent');
      return action;
    },
  };
  const context = {
    project,
    motion,
    status,
    detail: document.createElement('section'),
    ...motionExecution(project, runtime, status, (message) => {
      throw Error(message);
    }),
  };
  const host = mountAgent(
    context,
    { context: () => ({}) },
    () => {},
    () => ({
      node: document.createElement('div'),
      refresh() {},
      stop() {},
    }),
  );
  const { current } = await createTools(
    (name, description, schema, execute) => [name, execute],
    new AbortController().signal,
  );
  return {
    call: async (name, input) => (await current())[name](input, () => {}),
    dispose: host.detach,
    async run({ config, session, signal, event }) {
      const item = {
        prompt: session.messages.at(-1).content,
        answer: '',
        scene: id,
        directory: id,
        calls: [],
        paths: [],
        notes: [],
      };
      const chat = (session.turns ??= []);
      chat.push(item);
      let delivered = false;
      function report(name, input) {
        const call = { name, input };
        item.calls.push(call);
        event({ type: 'tool', name, state: 'start' });
        const finish = (result, failed, card) => {
          call.result = result;
          if (name === 'deliver_motion' && card) delivered = true;
          event({ type: 'tool', name, state: failed ? 'error' : 'done' });
        };
        finish.progress = () => {};
        return finish;
      }
      await runAgent(
        { chat, item, turn: {}, selected: [], media: [], usage() {} },
        config,
        signal,
        report,
        (text) => {
          item.answer += text;
        },
      );
      return { delivered };
    },
  };
}
