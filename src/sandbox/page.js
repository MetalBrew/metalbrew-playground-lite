import { z } from 'zod/mini';
import { sceneModules } from '../workspace/modules.js';
import { validation } from '../demos/recording-format.js';
import { mountPanel } from './panel.js';
import { drawing } from './drawing.js';

export async function start(port, { files, panel, demo, shared }) {
  const send = port.postMessage.bind(port);
  const modules = sceneModules(files);
  const code = shared ? {} : await modules.load('scene/scripts/index.js');
  const methods = new Map();
  const result = {};
  if (panel) {
    const update = mountPanel(panel, modules.asset, code, send);
    methods.set('status', update);
  } else {
    if (shared) {
      const { initialize } = await modules.load('scene/scripts/visual.js');
      methods.set('initialize', async () => {
        const { visual, flush } = drawing();
        const update = await initialize({ visual });
        methods.set('frame', (snapshot) => {
          update?.(snapshot);
          return flush();
        });
        return flush();
      });
    }
    if (demo) {
      const hooks = (await modules.load('scene/scripts/recording.js')).default;
      const rows = (await modules.load('scene/scripts/demo-status.js')).default ?? [];
      result.demoIntro = String(code.demoIntro ?? '');
      result.demoPanel = !!code.demoPanel;
      result.rows = rows.map((row) => String(row.label()));
      result.recording = !!hooks;
      methods.set('recording', (recording) => {
        hooks.validate?.(recording, validation);
        for (const frame of recording.frames) {
          hooks.validateFrame?.(frame, validation);
          hooks.prepareReplay?.(frame);
        }
        return recording;
      });
      methods.set('rows', (status) =>
        rows.map((row) => [String(row.value(status)), !!row.complete?.(status)]),
      );
    } else if (code.sceneCommand) {
      const { description, schema, message } = code.sceneCommand;
      const input = z.strictObject(schema(z));
      result.command = { description: String(description), schema: z.toJSONSchema(input, { io: 'input' }) };
      methods.set('command', ({ input, status }) => message(input, status));
    }
  }
  port.onmessage = async ({ data: { id, method, args } }) => {
    try {
      const value = await methods.get(method)(args);
      if (id) send({ id, value });
    } catch (error) {
      send({ id, error: String(error.message || error) });
    }
  };
  send({ id: 0, value: result });
}
