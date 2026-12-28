import More from '@icon-park/svg/es/icons/More';
import { renderGlyph } from './lite-icons.js';
import './agent-icons.css';

const agents = [
  ['codex', 'Codex'],
  ['claudecode', 'Claude Code'],
  ['deepseek', 'DSH (DeepSeek Harness)'],
  ['workbuddy', 'WorkBuddy'],
  ['antigravity', 'Antigravity'],
];

export function agentIcons(other) {
  const icons = agents.map(
    ([file, name], i) =>
      `<img style="--index:${i}" src="/brand/agents/${file}.svg" alt="${name}" title="${name}" draggable="false">`,
  );
  return `<span class="agent-icons">${icons.join('')}
    <span style="--index:${agents.length}" role="img" aria-label="${other}" title="${other}">${renderGlyph(More, 16)}</span>
  </span>`;
}
