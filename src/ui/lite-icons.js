import ArrowLeft from '@icon-park/svg/es/icons/ArrowLeft';
import ArrowRight from '@icon-park/svg/es/icons/ArrowRight';
import Caution from '@icon-park/svg/es/icons/Caution';
import CheckOne from '@icon-park/svg/es/icons/CheckOne';
import ClickTap from '@icon-park/svg/es/icons/ClickTap';
import Close from '@icon-park/svg/es/icons/Close';
import CollapseTextInput from '@icon-park/svg/es/icons/CollapseTextInput';
import Command from '@icon-park/svg/es/icons/Command';
import Cones from '@icon-park/svg/es/icons/Cones';
import CoordinateSystem from '@icon-park/svg/es/icons/CoordinateSystem';
import Copy from '@icon-park/svg/es/icons/Copy';
import Down from '@icon-park/svg/es/icons/Down';
import Drag from '@icon-park/svg/es/icons/Drag';
import ExpandTextInput from '@icon-park/svg/es/icons/ExpandTextInput';
import HandDrag from '@icon-park/svg/es/icons/HandDrag';
import HandUp from '@icon-park/svg/es/icons/HandUp';
import Help from '@icon-park/svg/es/icons/Help';
import Iphone from '@icon-park/svg/es/icons/Iphone';
import LoadingOne from '@icon-park/svg/es/icons/LoadingOne';
import Mouse from '@icon-park/svg/es/icons/Mouse';
import Move from '@icon-park/svg/es/icons/Move';
import Pause from '@icon-park/svg/es/icons/Pause';
import PlayOne from '@icon-park/svg/es/icons/PlayOne';
import Ppt from '@icon-park/svg/es/icons/Ppt';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Right from '@icon-park/svg/es/icons/Right';
import RobotOne from '@icon-park/svg/es/icons/RobotOne';
import Rotate from '@icon-park/svg/es/icons/Rotate';
import Round from '@icon-park/svg/es/icons/Round';
import Square from '@icon-park/svg/es/icons/Square';
import Sum from '@icon-park/svg/es/icons/Sum';
import Tips from '@icon-park/svg/es/icons/Tips';
import Up from '@icon-park/svg/es/icons/Up';
import Usb from '@icon-park/svg/es/icons/Usb';
import VirtualRealityGlasses from '@icon-park/svg/es/icons/VirtualRealityGlasses';
import VrGlasses from '@icon-park/svg/es/icons/VrGlasses';

export function renderGlyph(symbol, size = 18, { theme = 'outline', strokeWidth = 2.5 } = {}) {
  return symbol({ theme, size, fill: 'currentColor', strokeWidth }).replace(/<\?xml[^>]*>/g, '');
}

export const glyph = (symbol, size) =>
  `<span class="icon" aria-hidden="true">${renderGlyph(symbol, size, { theme: symbol === PlayOne ? 'filled' : 'outline' })}</span>`;

const icons = {
  tips: [Tips, 3.2],
  cones: [Cones, 2.5],
  'coordinate-system': [CoordinateSystem, 2.5],
  'expand-text-input': [ExpandTextInput, 2.5],
  'collapse-text-input': [CollapseTextInput, 2.5],
  ppt: [Ppt, 2.5],
  notice: [Caution, 4, 'filled'],
  arrow: [ArrowRight, 2.5],
  back: [ArrowLeft, 2.5],
  down: [Down, 2.5],
  right: [Right, 2.5],
  up: [Up, 2.5],
  mouse: [Mouse, 2.5],
  vr: [VrGlasses, 2.5],
  headset: [VirtualRealityGlasses, 2.5],
  phone: [Iphone, 2.5],
  hand: [HandDrag, 2.5],
  palm: [HandUp, 2.5],
  robot: [RobotOne, 2.5, 'filled'],
  command: [Command, 2.5],
  refresh: [Refresh, 2.5],
  check: [CheckOne, 2.5],
  caution: [Caution, 2.5],
  usb: [Usb, 2.5],
  copy: [Copy, 2.5],
  pause: [Pause, 2.5],
  play: [PlayOne, 2.5],
  sum: [Sum, 2.5],
  close: [Close, 2.5],
  move: [Move, 2.5],
  rotate: [Rotate, 2.5],
  loading: [LoadingOne, 2.5],
  help: [Help, 2.5, 'filled'],
  stop: [Square, 2.5, 'filled'],
  tap: [ClickTap, 2.5],
  drag: [Drag, 2.5, 'filled'],
  dot: [Round, 4, 'filled'],
};

export function icon(name, size = 24) {
  const [symbol, strokeWidth, theme] = icons[name];
  return `<span class="icon" aria-hidden="true">${renderGlyph(symbol, Math.round(size * 0.9), { theme, strokeWidth })}</span>`;
}

export const statusDot = (color) =>
  `<span class="xr-dot ${color}" aria-hidden="true">${renderGlyph(Round, 9, { theme: 'filled' })}</span>`;
