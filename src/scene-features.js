import Setting from '@icon-park/svg/es/icons/Setting';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import GameHandle from '@icon-park/svg/es/icons/GameHandle';
import Code from '@icon-park/svg/es/icons/Code';
import Close from '@icon-park/svg/es/icons/Close';
import Cube from '@icon-park/svg/es/icons/Cube';
import Lightning from '@icon-park/svg/es/icons/Lightning';
import Caution from '@icon-park/svg/es/icons/Caution';
import mujoco from './mujoco.svg?raw';

const glyphs = { particles: Cube, position: Setting, torque: Lightning, notebook: Experiment, teleop: GameHandle, python: Code, caution: Caution, close: Close };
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
  const mode = entry.notebook?.mode;
  return [
    ...(mode === 'python' ? [] : [
      { kind: 'simulation', label: 'MuJoCo 仿真', description: 'MuJoCo WASM 物理仿真', supported: true },
      ...(entry.engines?.includes('Jolt') ? [{ kind: 'particles', label: 'Jolt 颗粒', description: 'Jolt 执行颗粒碰撞，MuJoCo 执行机器人与道具', supported: true }] : []),
    ]),
    { kind: mode === 'python' ? 'python' : mode === 'dynamics' ? 'torque' : 'position', label: mode === 'python' ? 'Python 计算' : mode === 'dynamics' ? '力矩控制' : '位置控制', description: mode === 'python' ? '纯 Python 计算，不加载 3D 场景' : mode === 'dynamics' ? 'MIT / 力矩控制，由 MuJoCo 动力学执行' : '关节位置与末端位姿控制', supported: true },
    { kind: 'teleop', label: '遥操', description: '键鼠、XR 头显和手机遥操', supported: !entry.notebook && entry.teleop !== false },
    { kind: 'notebook', label: 'Notebook', description: '可编辑、可执行的 Python 笔记本', supported: !!entry.notebook },
  ];
}

export function featureTags(entry, compact = false) {
  const features = sceneFeatures(entry).filter((feature) => !compact || (feature.supported && !['simulation', 'particles'].includes(feature.kind)));
  return `<span class="${compact ? 'feature-icons' : 'feature-support'}" aria-label="特性支持">${features.map(({ kind, label, description, supported }) => {
    const title = supported ? description : `不支持 ${label}`;
    const symbol = supported ? featureIcon(kind, compact ? 16 : 20, compact) : `<span class="feature-unavailable" aria-hidden="true">${featureIcon('close', 16)}</span>`;
    return `<span class="feature-tag feature-${kind}${supported ? '' : ' is-unavailable'}" title="${title}"${compact ? ` role="img" aria-label="${label}：${title}"` : ''}>${symbol}${compact ? '' : `<span>${label}</span>`}</span>`;
  }).join('')}</span>`;
}
