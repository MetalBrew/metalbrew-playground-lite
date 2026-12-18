import { msg } from '../locales/index.js';
import Connect from '@icon-park/svg/es/icons/Connect';
import '../sim2real/style.css';
import Magic from '@icon-park/svg/es/icons/Magic';
import Setting from '@icon-park/svg/es/icons/Setting';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import GameHandle from '@icon-park/svg/es/icons/GameHandle';
import Cube from '@icon-park/svg/es/icons/Cube';
import Lightning from '@icon-park/svg/es/icons/Lightning';
import mujoco from './mujoco.svg?raw';
import { mobileDevice } from '../ui/mobile-layout.js';

const glyphs = { sim2real: Connect, studio: Magic, particles: Cube, position: Setting, torque: Lightning, notebook: Experiment, teleop: GameHandle };
let iconId = 0;
function filledIcon(name, size) {
  const id = `feature-icon-${++iconId}`;
  return glyphs[name]({ size, theme: 'filled', strokeWidth: 3, fill: 'currentColor' })
    .replace(/<\?xml[^>]*\?>/, '')
    .replace(/<svg([^>]*)>([\s\S]*)<\/svg>/, (_, attributes, paths) => `<svg${attributes}><defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48" style="mask-type:luminance">${paths.replace(/#fff/gi, '#000').replaceAll('currentColor', '#fff')}</mask><mask id="${id}-cutout" maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48" style="mask-type:luminance"><rect width="48" height="48" fill="#fff"/><g transform="translate(6 6) scale(.75)"><rect width="48" height="48" fill="#000" mask="url(#${id})"/></g></mask></defs><rect class="feature-glyph" width="48" height="48" fill="currentColor" mask="url(#${id})"/><circle class="feature-disc" cx="24" cy="24" r="24" fill="currentColor" mask="url(#${id}-cutout)"/></svg>`);
}
export const featureIcon = (name, size = 20) => name === 'simulation'
  ? `<span class="simulation-mark" aria-hidden="true">${mujoco}</span>`
  : `<span class="icon" aria-hidden="true">${filledIcon(name, size)}</span>`;

export function sceneFeatures(entry) {
  if (entry.features) return entry.features;
  const mode = (entry.notebook || entry.studio)?.mode;
  const studio = !!(entry.studio || entry.automation || entry.videoImitation);
  const teleop = !entry.notebook && !studio && entry.teleop !== false;
  return [
    entry.videoImitation ? { kind: 'position', label: msg.features.playback, description: msg.features.playbackHint } :
    entry.limitedTorqueServo ? { kind: 'position', label: msg.engine.servo, description: msg.features.torqueHint } :
    { kind: mode === 'dynamics' ? 'torque' : 'position', label: mode === 'dynamics' ? msg.engine.torque : msg.features.position, description: entry.studio ? msg.features.positionHint : mode === 'dynamics' ? msg.features.mitHint : msg.features.simplifiedHint },
    ...(teleop ? [{ kind: 'teleop', label: msg.features.teleoperation, description: msg.features.teleoperationHint }] : []),
    ...(studio ? [{ kind: 'studio', label: 'Studio', description: entry.automation ? msg.features.roboapiHint : entry.videoImitation ? msg.features.imitationHint : msg.features.studioHint }] : []),
    ...(entry.sim2real && !mobileDevice ? [{ kind: 'sim2real', label: entry.notebook ? msg.features.control : msg.features.input, description: entry.notebook ? msg.features.notebookControl : msg.features.gateway }] : []),
    ...(entry.notebook ? [{ kind: 'notebook', label: 'Create', description: msg.features.notebookHint }] : []),
  ];
}

export function featureTags(entry, { labels = false } = {}) {
  const features = sceneFeatures(entry);
  const tags = labels ? [
    { kind: 'simulation', label: 'MuJoCo', description: entry.videoImitation ? msg.features.kinematicsHint : entry.studio ? msg.features.trackingHint : msg.features.physicsHint },
    ...(entry.engines?.includes('Jolt') ? [{ kind: 'particles', label: 'Jolt', description: msg.features.joltHint }] : []),
    ...features,
  ] : features;
  return `<span class="${labels ? 'feature-support' : 'feature-icons'}" aria-label="${msg.features.title}">${tags.map(({ kind, label, description }) => {
    const attributes = labels ? 'tabindex="0"' : `role="img" aria-label="${label} · ${description}"`;
    return `<span class="feature-tag feature-${kind}" data-feature-tooltip="${description}" data-feature-title="${label}" ${attributes}>${featureIcon(kind, labels ? 14 : 16)}${labels ? label : ''}</span>`;
  }).join('')}</span>`;
}
