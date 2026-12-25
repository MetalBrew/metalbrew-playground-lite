export function Skill({ size = 24, fill = 'currentColor' } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${fill}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4.9 8.2a2 2 0 0 1 1-1.73l6.65-3.84a2 2 0 0 1 2 0l3.55 2.05a2 2 0 0 1 1 1.73v9.39a2 2 0 0 1-1 1.73l-6.65 3.84a2 2 0 0 1-2 0L5.9 19.32a2 2 0 0 1-1-1.73Z"/>
    <path d="m5.2 7.2 5.25 3.04 8.35-4.83M10.45 10.24v11.32M4.9 12.39l5.55 3.21 8.65-5"/>
  </svg>`;
}

Skill.keywords = '技能 Lite Agent skill';

export function Gripper({ size = 24 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M9 3h6v4H9zM5 7h14v5H5zM6 12v8h3v-4m9-4v8h-3v-4"/></svg>`;
}
Gripper.keywords = '夹爪 Lite Robot gripper';

export function Mujoco({ size = 24 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="92 28 88 94" fill="currentColor"><desc>M from the official MuJoCo wordmark, https://mujoco.org/</desc><path d="M136.1,118.4l-19.7-47.3l-7.1,41.6H96.5l15.4-80.9l0,0L136.4,90l25.5-58.1l0,0l13.9,80.9H163l-6.3-41.6L136.1,118.4L136.1,118.4L136.1,118.4z"/></svg>`;
}
Mujoco.keywords = '仿真 MuJoCo simulation';

let serial = 0;
const robotHead = 'M8 17Q8 11 16 9L35 6Q40 5 44 8L54 14Q58 17 58 23V42Q58 49 51 51L32 55Q26 56 22 53L12 47Q8 45 8 39Z';
export function RobotAvatar({ size = 24, real = false, empty = false } = {}) {
  if (empty)
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
      <path d="${robotHead}" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="6 7"/>
    </svg>`;
  const gradient = real && 'robot-cover-' + ++serial;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
    ${gradient ? `<defs><linearGradient id="${gradient}" x2="90%" y2="80%"><stop stop-color="#37e3de"/><stop offset=".38" stop-color="#529aff"/><stop offset=".67" stop-color="#a069ff"/><stop offset="1" stop-color="#ff8498"/></linearGradient></defs>` : ''}
    <path fill="#47535b" d="M23 42h20v11q-10 7-20 0z"/>
    <path fill="#30383f" d="M23 45h20v6q-10 7-20 0z"/>
    <path fill="#e5e5e2" stroke="#15252f" stroke-opacity=".1" d="${robotHead}"/>
    <path fill="${gradient ? `url(#${gradient})` : 'currentColor'}" d="M8 17Q8 11 16 9L35 6Q40 5 44 8L48 10.5L24 15Q17 16 17 23V42L8 37Z"/>
    <path fill="#182b36" fill-opacity=".12" d="M8 16L22 24V53L12 47Q8 45 8 39Z"/>
    <path fill="#fff" fill-opacity=".32" d="M10 13Q12 10 16 9L35 6Q40 5 44 8L49 11L21 17Z"/>
    <g transform="translate(25 20) skewY(-10)">
      <rect width="33" height="37" rx="9" fill="#f9f8f4"/>
      <rect x="2" y="2" width="30" height="34" rx="8" fill="#edece9"/>
      <g stroke="#22282b" stroke-linecap="round"><path stroke-width="2.8" d="M12 14v6m9-6v6"/><path stroke-width="1.6" d="M10 10h4m5 0h4"/></g>
      <circle cx="29" cy="8" r="1.5" fill="#a2a4a4"/>
    </g></svg>`;
}
RobotAvatar.keywords = '机器人头像 Lite Robot avatar';

// Match the HMI panel's original silhouettes and insets on its 256-unit grid.
function panelIcon(keywords, shapes) {
  const render = ({ size = 24 } = {}) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 256 256" fill="none" stroke="currentColor" stroke-width="22" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`;
  render.keywords = '交互屏 HMI ' + keywords;
  return render;
}

export const HmiBack = panelIcon('返回 back', '<path d="M164 56l-72 72 72 72"/>');
export const HmiNext = panelIcon('前进 next', '<path d="M92 56l72 72-72 72"/>');
export const HmiUp = panelIcon('收起 up', '<path d="M56 164l72-72 72 72"/>');
export const HmiPlay = panelIcon(
  '启动 play',
  '<path d="M80 48v160l136-80Z" fill="currentColor" stroke-width="16"/>',
);
export const HmiStop = panelIcon(
  '停止 stop',
  '<rect x="54" y="54" width="148" height="148" rx="12" fill="currentColor" stroke="none"/>',
);
export const HmiCamera = panelIcon(
  '相机 camera',
  '<path d="M52 72h32l16-24h56l16 24h32a12 12 0 0 1 12 12v108a12 12 0 0 1-12 12H52a12 12 0 0 1-12-12V84a12 12 0 0 1 12-12Z"/><circle cx="128" cy="136" r="33"/>',
);
export const HmiInfo = panelIcon(
  '信息 info',
  '<circle cx="128" cy="128" r="88"/><circle cx="124" cy="88" r="15" stroke="none" fill="currentColor"/><path d="M120 124q8 0 8 8v28q0 8 8 8"/>',
);
export const HmiChip = panelIcon(
  '机型 chip',
  '<rect x="54" y="54" width="148" height="148" rx="8"/><path d="M102 102h52v52h-52zM106 32v22m44-22v22m-44 148v22m44-22v22M32 106h22m-22 44h22m148-44h22m-22 44h22"/>',
);
export const HmiArm = panelIcon(
  '关节 arm',
  '<circle cx="128" cy="58" r="22"/><path d="M40 134q88-44 176 0m-88-22v42l-59 65m59-65 59 65"/>',
);
export const HmiHand = panelIcon(
  '末端 hand',
  '<path d="M90 128V72a18.5 18.5 0 0 1 37 0v25m0-25a18.5 18.5 0 0 1 37 0v25m0-10a18.5 18.5 0 0 1 37 0v40a74 74 0 0 1-148 0v-11q0-18 18-18h19"/>',
);
export const HmiLift = panelIcon(
  '升降 lift',
  '<path d="M54 99v58m37-118v178m37-148v118m37-88v58m37-73v88"/>',
);
export const HmiTeleop = panelIcon(
  '遥操 gamepad',
  '<path d="M84 54h88a48 48 0 0 1 0 96h-66l-35 41a27 27 0 0 1-47-22l12-75a48 48 0 0 1 48-40Zm136 40 12 75a27 27 0 0 1-47 22l-35-41M62 106h30m-15-15v30m58-15h22"/>',
);

export function CameraAvatar({ size = 24 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
    <path fill="#9ea9b1" d="M6 21q0-4 4-5l31-8q3-1 6 1l10 6q3 2 3 6v22q0 5-5 6l-30 8q-3 1-6-1L9 50q-3-2-3-6Z"/>
    <path fill="#f8fafb" d="m8 17 33-9q3-1 6 1l11 7-37 9Z"/>
    <g transform="translate(18 24) skewY(-15)">
      <rect width="42" height="35" rx="8" fill="#dce3e8"/>
      <rect x="3" y="3" width="36" height="29" rx="6" fill="#25313e"/>
      <circle cx="20" cy="17.5" r="10" stroke="#718191" stroke-width="2" fill="#0e1824"/>
      <circle cx="20" cy="17.5" r="5" fill="#41668a"/>
      <circle cx="18" cy="15" r="2.5" fill="#ddf6ff"/>
      <circle cx="34" cy="8" r="1.8" fill="#6ce7bc"/>
    </g></svg>`;
}
CameraAvatar.keywords = '相机 摄像机 Camera';

export function PositionHandle({ size = 24 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
    <path stroke="#4695f8" d="M12 13V2m-3 3 3-3 3 3"/>
    <path stroke="#ed6161" d="m12 13 9.5 5.5-4 1.2m4-1.2-1-4"/>
    <path stroke="#10b982" d="M12 13 2.5 18.5l4 1.2m-4-1.2 1-4"/>
    <circle cx="12" cy="13" r="2.3" fill="var(--surface-solid)" stroke="currentColor" stroke-width="1.6"/>
  </svg>`;
}
PositionHandle.keywords = '编辑位置 Edit position';
