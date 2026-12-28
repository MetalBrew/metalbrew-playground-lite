import { msg } from './messages.js';
import { panelCommands } from '@lite/shared/scene-command.js';
import { setStatusData, setStatusText } from '@lite/shared/status-panel.js';
export const demoIntro = msg.parcels.demo;

const controls = panelCommands({
  objects: 'Reset parcels (重置包裹) without changing the belt',
  belt: 'Set running (暂停/启动传送带) or speed in m/s (传送带速度). Returns belt and beltSpeed',
});
export const sceneCommand = {
  description: controls.description,
  schema: (z) => ({
    ...controls.schema(z),
    running: z.optional(z.boolean()),
    speed: z.optional(z.number().check(z.gte(0.01), z.lte(0.2))),
  }),
  message({ action, running, speed }) {
    if (action === 'belt') {
      if (running == null && speed == null) throw Error('Specify running or speed');
      return { type: action, value: running, speed };
    }
    if (running != null || speed != null) throw Error('Belt parameters require action=belt');
    return controls.message({ action });
  },
};

function updateBeltButton(button, running) {
  setStatusData(button, 'running', running);
  setStatusText(button, running ? msg.parcels.pause : msg.parcels.start);
}

export function observe({ belt, beltSpeed }, { detail }) {
  if (belt === undefined) return;
  const button = detail.querySelector('[data-command="belt"]');
  const speed = detail.querySelector('#belt-speed');
  if (!button || !speed) return;
  updateBeltButton(button, belt);
  if (document.activeElement !== speed && speed.valueAsNumber !== beltSpeed) speed.valueAsNumber = beltSpeed;
  setStatusText(detail.querySelector('#belt-value'), `${beltSpeed.toFixed(2)} m/s`);
}

export function action(action, button, { command }) {
  if (action !== 'belt') return;
  const running = button.dataset.running !== 'true';
  updateBeltButton(button, running);
  command('belt', sceneCommand.message({ action, running }));
  return true;
}

export function input(target, { root, command }) {
  if (target.id !== 'belt-speed') return;
  const speed = target.valueAsNumber;
  setStatusText(root.querySelector('#belt-value'), `${speed.toFixed(2)} m/s`);
  command('belt', sceneCommand.message({ action: 'belt', speed }));
}
