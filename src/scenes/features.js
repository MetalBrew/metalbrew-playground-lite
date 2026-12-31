import { msg } from '../locales/index.js';
import Connect from '@icon-park/svg/es/icons/Connect';
import '../sim2real/style.css';
import Headset from '@icon-park/svg/es/icons/Headset';
import Magic from '@icon-park/svg/es/icons/Magic';
import MovieBoard from '@icon-park/svg/es/icons/MovieBoard';
import GameHandle from '@icon-park/svg/es/icons/GameHandle';
import Cube from '@icon-park/svg/es/icons/Cube';
import { Mujoco } from '../ui/custom-icons.js';
import { renderGlyph } from '../ui/icon-park.js';
import { canTeleop, mobileDevice } from '../ui/device.js';

export const studioIcons = { motion: Magic, video: MovieBoard, roleplay: Headset };
const glyphs = { sim2real: Connect, studio: Magic, particles: Cube, teleop: GameHandle };
let iconId = 0;
function filledIcon(name, size) {
  const id = `feature-icon-${++iconId}`;
  return renderGlyph(glyphs[name], size, { theme: 'filled', strokeWidth: 3 }).replace(
    /<svg([^>]*)>([\s\S]*)<\/svg>/,
    (_, attributes, paths) =>
      `<svg${attributes}><defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48" style="mask-type:luminance">${paths.replace(/#fff/gi, '#000').replaceAll('currentColor', '#fff')}</mask><mask id="${id}-cutout" maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48" style="mask-type:luminance"><rect width="48" height="48" fill="#fff"/><g transform="translate(6 6) scale(.75)"><rect width="48" height="48" fill="#000" mask="url(#${id})"/></g></mask></defs><rect class="feature-glyph" width="48" height="48" fill="currentColor" mask="url(#${id})"/><circle class="feature-disc" cx="24" cy="24" r="24" fill="currentColor" mask="url(#${id}-cutout)"/></svg>`,
  );
}
export const featureIcon = (name, size = 20) =>
  name === 'simulation'
    ? `<span class="simulation-mark" aria-hidden="true">${renderGlyph(Mujoco, size)}</span>`
    : `<span class="icon" aria-hidden="true">${filledIcon(name, size)}</span>`;

export function sceneFeatures(entry) {
  const studio = !!entry.lab;
  return [
    ...(canTeleop(entry)
      ? [{ kind: 'teleop', label: msg.features.teleoperation, description: msg.features.teleoperationHint }]
      : []),
    ...(studio
      ? [
          {
            kind: 'studio',
            label: 'Studio',
            description: entry.lab === 'roleplay' ? entry.summary : entry.lab === 'video' ? msg.features.imitationHint : msg.features.studioHint,
          },
        ]
      : []),
    ...(entry.sim2real && !mobileDevice
      ? [
          {
            kind: 'sim2real',
            label: entry.workspace ? msg.features.control : msg.features.input,
            description: entry.workspace ? msg.features.notebookControl : msg.features.gateway,
          },
        ]
      : []),
  ];
}

export function featureTags(entry, { labels = false } = {}) {
  const features = sceneFeatures(entry);
  const tags = labels
    ? [
        {
          kind: 'simulation',
          label: 'MuJoCo',
          description:
            entry.lab === 'video'
              ? msg.features.kinematicsHint
              : entry.studio
                ? msg.features.trackingHint
                : msg.features.physicsHint,
        },
        ...(entry.engines?.includes('Jolt')
          ? [{ kind: 'particles', label: 'Jolt', description: msg.features.joltHint }]
          : []),
        ...features,
      ]
    : features;
  return `<span class="${labels ? 'feature-support' : 'feature-icons'}" aria-label="${msg.features.title}">${tags
    .map(({ kind, label, description }) => {
      const attributes = labels ? 'tabindex="0"' : `role="img" aria-label="${label} · ${description}"`;
      return `<span class="feature-tag feature-${kind}" data-feature-tooltip="${description}" data-feature-title="${label}" ${attributes}>${featureIcon(kind, labels ? 14 : 16)}${labels ? label : ''}</span>`;
    })
    .join('')}</span>`;
}
