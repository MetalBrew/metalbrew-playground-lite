import { defaultSeed, seedCount } from './layout.js';

const actions = ['clutter', 'scatter', 'next-seed', 'reference'];
export const sceneCommand = {
  description:
    'Reposition all nine desk objects in SIM using the current or supplied seed. clutter (凌乱摆放, default) allows tipping and stacking. scatter (分散摆放) replays the original separated layout. next-seed (换一组) increments the seed in the same mode. reference (整理参考) places the goal layout. Scoring requires 0.35 s at rest.',
  schema: (z) => ({
    action: z.enum(actions),
    seed: z.optional(z.int().check(z.gte(0), z.lt(seedCount))),
  }),
  message({ action, seed }, status) {
    const base = seed ?? status?.deskSeed ?? defaultSeed;
    return {
      type: 'desk-layout',
      seed: (base + Number(action === 'next-seed')) % seedCount,
      reference: action === 'reference',
      ...(action === 'clutter' || action === 'scatter' ? { cluttered: action === 'clutter' } : {}),
    };
  },
};

let seedInput;
export function observe({ deskSeed, cluttered, reference }, { detail, reset }) {
  if (deskSeed == null) return;
  if (!seedInput || !detail.contains(seedInput)) seedInput = detail.querySelector('.desk-seed input');
  if (seedInput && (reset || seedInput.defaultValue !== String(deskSeed))) {
    seedInput.defaultValue = deskSeed;
    seedInput.value = deskSeed;
  }
  const active = reference ? 'reference' : cluttered ? 'clutter' : 'scatter';
  for (const button of detail.querySelectorAll('.button-row [data-command]')) {
    if (button.dataset.command === 'next-seed') continue;
    const selected = button.dataset.command === active;
    button.classList.toggle('selected', selected);
    if (button.ariaPressed !== String(selected)) button.ariaPressed = String(selected);
  }
}

export function action(action, button, { command }) {
  if (!actions.includes(action)) return;
  const input = button.closest('[data-panel]').querySelector('input');
  if (!input.reportValidity()) return true;
  const { type, ...message } = sceneCommand.message({ action, seed: input.valueAsNumber });
  input.value = message.seed;
  command(type, message);
  return true;
}
