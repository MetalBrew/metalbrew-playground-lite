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
    { kind: 'simulation', label: entry.videoImitation ? 'MuJoCo 运动学' : 'MuJoCo 仿真', description: entry.videoImitation ? '用 MuJoCo 计算各连杆的位置和朝向，并检查动作轨迹的自碰撞。' : entry.studio ? '由 MuJoCo 推进物理仿真，跟踪关节目标并验证轨迹的碰撞和跟踪误差。' : simulation ? '通过 MuJoCo WASM 完成场景中物体的高级物理模拟，包括接触、碰撞与关节约束。' : '当前场景不加载 MuJoCo 仿真环境。', supported: simulation },
    ...(simulation ? [
      ...(entry.engines?.includes('Jolt') ? [{ kind: 'particles', label: 'Jolt 物理引擎', description: '通过 Jolt 刚体物理库完成场景中的粒子模拟，处理大量颗粒之间的接触与碰撞。', supported: true }] : []),
      entry.videoImitation ? { kind: 'position', label: '关节轨迹回放', description: '按视频时间直接采样关节角，使机器人动作与视频同步。', supported: true } :
      entry.limitedTorqueServo ? { kind: 'position', label: '有限力矩位置伺服', description: '通过带力矩上限的关节位置伺服跟踪目标，让机械臂和夹爪在接触物体时保留顺应性。', supported: true } :
      { kind: mode === 'dynamics' ? 'torque' : 'position', label: mode === 'dynamics' ? '力矩控制' : '位置控制', description: entry.studio ? '把固定轨迹作为关节位置目标，由位置控制器在仿真中跟踪。' : mode === 'dynamics' ? '通过 MIT 控制接口控制机器人关节，由 MuJoCo 执行完整的动力学仿真。' : '通过关节位置与末端位姿直接控制机器人，关注运动学模拟，并简化动力学模型。', supported: true },
    ] : []),
    { kind: 'teleop', label: '遥操', description: teleop ? '可以通过键鼠、头显、手机或手势，对例程中的机器人进行遥操控制，直观体验末端运动与物体交互。' : '当前例程不支持遥操控制。', supported: teleop },
    ...(studio ? [{ kind: 'studio', label: 'Studio', description: entry.automation ? '使用自然语言指令，让 RoboAPI 在仿真中执行任务。' : entry.videoImitation ? '从视频提取三维姿态并生成机器人动作。' : '通过自然语言与 AI 协作，编写 Python、生成动作并在仿真中验证。', supported: true }] : []),
    ...(entry.sim2real ? [{ kind: 'sim2real', label: entry.notebook ? '真机控制' : '动作输入', description: entry.notebook ? '连接局域网机器人，运行当前 Notebook。' : '配对后将网页关节姿态发送给网关。', supported: true }] : []),
    { kind: 'notebook', label: 'Notebook', description: entry.notebook ? '提供基于 Pyodide 的内建 Notebook，通过显式 Python 代码运行例程逻辑。可以直接编辑和运行代码，观察机器人或计算结果的变化。' : '当前例程不支持 Notebook。', supported: !!entry.notebook },
  ];
  return studio ? features.filter((item) => item.supported) : features;
}

export function featureTags(entry, compact = false) {
  const features = sceneFeatures(entry).filter((feature) => !compact || (feature.supported && !['simulation', 'particles'].includes(feature.kind)));
  return `<span class="${compact ? 'feature-icons' : 'feature-support'}" aria-label="特性支持">${features.map(({ kind, label, description, supported }) => {
    const symbol = supported ? featureIcon(kind, compact ? 16 : 20, compact) : `<span class="feature-unavailable" aria-hidden="true">${featureIcon('close', 16)}</span>`;
    return `<span class="feature-tag feature-${kind}${supported ? '' : ' is-unavailable'}" data-feature-tooltip="${description}"${compact ? ` data-feature-title="${label}" role="img" aria-label="${label}：${description}"` : ' tabindex="0"'}>${symbol}${compact ? '' : `<span>${label}</span>`}</span>`;
  }).join('')}</span>`;
}
