import { defaultSeed, seedCount } from './layout.js';

const actions = ['scatter', 'next-seed', 'reference'];
export const sceneCommand = {
  description:
    'Reposition all nine desk objects in SIM. scatter (按种子摆放) repeats the current or supplied seed, next-seed (换一组) increments it, reference (整理参考) places the goal layout. Returns live status. Scoring requires 0.35 s at rest.',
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
    };
  },
};

let seedInput;
export function observe({ deskSeed }, { detail, reset }) {
  if (deskSeed == null) return;
  if (!seedInput || !detail.contains(seedInput)) seedInput = detail.querySelector('.desk-seed input');
  if (seedInput && (reset || seedInput.defaultValue !== String(deskSeed))) {
    seedInput.defaultValue = deskSeed;
    seedInput.value = deskSeed;
  }
}

export function action(action, button, { command }) {
  if (!actions.includes(action)) return;
  const input = button.closest('[data-panel]').querySelector('input');
  if (!input.reportValidity()) return true;
  const { type, seed, reference } = sceneCommand.message({ action, seed: input.valueAsNumber });
  input.value = seed;
  command(type, { seed, reference });
  return true;
}
