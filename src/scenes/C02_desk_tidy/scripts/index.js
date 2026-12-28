import { seedCount } from './layout.js';

export function action(action, button, { command }) {
  if (!['scatter', 'next-seed', 'reference'].includes(action)) return;
  const input = button.closest('[data-panel]').querySelector('input');
  if (!input.reportValidity()) return true;
  const seed = (input.valueAsNumber + Number(action === 'next-seed')) % seedCount;
  input.value = seed;
  command('desk-layout', { seed, reference: action === 'reference' });
  return true;
}
