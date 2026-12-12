import { msg } from './language.js';
import Connect from '@icon-park/svg/es/icons/Connect';
import './sim2real/style.css';
import Magic from '@icon-park/svg/es/icons/Magic';
import Setting from '@icon-park/svg/es/icons/Setting';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import GameHandle from '@icon-park/svg/es/icons/GameHandle';
import Close from '@icon-park/svg/es/icons/Close';
import Cube from '@icon-park/svg/es/icons/Cube';
import Lightning from '@icon-park/svg/es/icons/Lightning';
import Caution from '@icon-park/svg/es/icons/Caution';
import mujoco from './mujoco.svg?raw';
import { mobileDevice } from './mobile-layout.js';

const glyphs = { sim2real: Connect, studio: Magic, particles: Cube, position: Setting, torque: Lightning, notebook: Experiment, teleop: GameHandle, caution: Caution, close: Close };
let iconId = 0;
function filledIcon(name, size, badge) {
  const id = `feature-icon-${++iconId}`;
  return glyphs[name]({ size, theme: 'filled', strokeWidth: 3, fill: 'currentColor' })
    .replace(/<\?xml[^>]*\?>/, '')
    .replace(/<svg([^>]*)>([\s\S]*)<\/svg>/, (_, attributes, paths) => `<svg${attributes}><defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48" style="mask-type:luminance">${paths.replace(/#fff/gi, '#000').replaceAll('currentColor', '#fff')}</mask>${badge ? `<mask id="${id}-cutout" maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48" style="mask-type:luminance"><rect width="48" height="48" fill="#fff"/><g transform="translate(6 6) scale(.75)"><rect width="48" height="48" fill="#000" mask="url(#${id})"/></g></mask>` : ''}</defs><rect class="feature-glyph" width="48" height="48" fill="currentColor" mask="url(#${id})"/>${badge ? `<circle class="feature-disc" cx="24" cy="24" r="24" fill="currentColor" mask="url(#${id}-cutout)"/>` : ''}</svg>`);
}
export const featureIcon = (name, size = 20, badge = false) => name === 'simulation'
  ? `<span class="simulation-mark" aria-hidden="true">${mujoco}</span>`
  : `<span class="icon" aria-hidden="true">${filledIcon(name, size, badge)}</span>`;

export function sceneFeatures(entry) {
  if (entry.features) return entry.features;
  const mode = (entry.notebook || entry.studio)?.mode;
  const simulation = mode !== 'python';
  const studio = !!(entry.studio || entry.automation || entry.videoImitation);
  const teleop = !entry.notebook && !studio && entry.teleop !== false;
  const features = [
    { kind: 'simulation', label: entry.videoImitation ? msg.features.kinematics : msg.features.simulation, description: entry.videoImitation ? msg.features.kinematicsHint : entry.studio ? msg.features.trackingHint : simulation ? msg.features.physicsHint : msg.features.noPhysics, supported: simulation },
    ...(simulation ? [
      ...(entry.engines?.includes('Jolt') ? [{ kind: 'particles', label: msg.features.jolt, description: msg.features.joltHint, supported: true }] : []),
      entry.videoImitation ? { kind: 'position', label: msg.features.playback, description: msg.features.playbackHint, supported: true } :
      entry.limitedTorqueServo ? { kind: 'position', label: msg.engine.servo, description: msg.features.torqueHint, supported: true } :
      { kind: mode === 'dynamics' ? 'torque' : 'position', label: mode === 'dynamics' ? msg.engine.torque : msg.features.position, description: entry.studio ? msg.features.positionHint : mode === 'dynamics' ? msg.features.mitHint : msg.features.simplifiedHint, supported: true },
    ] : []),
    { kind: 'teleop', label: msg.features.teleoperation, description: teleop ? msg.features.teleoperationHint : msg.features.noTeleoperation, supported: teleop },
    ...(studio ? [{ kind: 'studio', label: 'Studio', description: entry.automation ? msg.features.roboapiHint : entry.videoImitation ? msg.features.imitationHint : msg.features.studioHint, supported: true }] : []),
    ...(entry.sim2real && !mobileDevice ? [{ kind: 'sim2real', label: entry.notebook ? msg.features.control : msg.features.input, description: entry.notebook ? msg.features.notebookControl : msg.features.gateway, supported: true }] : []),
    { kind: 'notebook', label: 'Notebook', description: entry.notebook ? msg.features.notebookHint : msg.features.noNotebook, supported: !!entry.notebook },
  ];
  return studio ? features.filter((item) => item.supported) : features;
}

export function featureTags(entry, compact = false) {
  const features = sceneFeatures(entry).filter((feature) => !compact || (feature.supported && !['simulation', 'particles'].includes(feature.kind)));
  return `<span class="${compact ? 'feature-icons' : 'feature-support'}" aria-label="${msg.features.title}">${features.map(({ kind, label, description, supported }) => {
    const symbol = supported ? featureIcon(kind, compact ? 16 : 20, compact) : `<span class="feature-unavailable" aria-hidden="true">${featureIcon('close', 16)}</span>`;
    return `<span class="feature-tag feature-${kind}${supported ? '' : ' is-unavailable'}" data-feature-tooltip="${description}"${compact ? ` data-feature-title="${label}" role="img" aria-label="${label} · ${description}"` : ' tabindex="0"'}>${symbol}${compact ? '' : `<span>${label}</span>`}</span>`;
  }).join('')}</span>`;
}
