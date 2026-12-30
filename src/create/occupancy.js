import { element } from '../ui/controls.js';
import { horizontalList } from '../ui/list.js';
import LinkBreak from '@icon-park/svg/es/icons/LinkBreak';
import { renderGlyph } from '../ui/lite-icons.js';
import { locale, msg } from '../locales/index.js';

const colorOf = (robot) => robot.color || '#25c5ce';

export function robotChip(robot) {
  const chip = element('span', 'robot-chip');
  chip.append(element('bdi', '', robot.id));
  chip.dataset.id = robot.id;
  if (robot.backend === 'real') chip.append(element('span', 'real-badge', 'REAL'));
  chip.style.setProperty('--robot-color', colorOf(robot));
  chip.title = robot.id + ' · ' + (locale === 'zh' ? '控制中' : 'In control');
  chip.setAttribute('aria-label', chip.title);
  if (robot.release) chip.append(releaseButton(robot));
  return chip;
}

export function releaseButton(robot) {
  const button = element('button', 'release-control');
  button.type = 'button';
  button.title = robot.id + ' · ' + msg.createMode.releaseControl;
  button.setAttribute('aria-label', button.title);
  button.innerHTML = renderGlyph(LinkBreak, 14);
  button.onclick = robot.release;
  return button;
}

export function robotTrack(row) {
  return row.querySelector('.robot-chips') ?? horizontalList(row, 'robot-chips', { fade: 16 }).track;
}

export function updateBadges(tags, chat, backend, node) {
  const robot = chat.binding;
  node.classList.toggle('is-rua', !!robot);
  if (robot) node.style.setProperty('--robot-color', colorOf(robot));
  else node.style.removeProperty('--robot-color');
  let row = tags.querySelector('.agent-robots');
  if (!robot && chat.robots?.size) {
    if (!row) {
      row = element('div', 'agent-robots');
      row.append(element('span', 'robot-label'), element('span', 'robot-count'));
      tags.append(row);
    }
    const robots = [...chat.robots.values()];
    const [label, count] = row.children;
    label.textContent = locale === 'zh' ? '正在占用：' : 'In use: ';
    count.textContent = locale === 'zh' ? `占用（${robots.length}）` : `In use (${robots.length})`;
    count.title = label.textContent + robots.map((robot) => robot.id).join(', ');
    robotTrack(row).replaceChildren(...robots.map(robotChip));
  } else row?.remove();
  let real = tags.querySelector('.agent-real');
  if (!real) {
    real = element('span', 'cr-badge agent-real', 'REAL');
    real.title = 'REAL';
    tags.append(real);
  }
  real.setAttribute('aria-hidden', String((robot?.backend ?? backend) !== 'real'));
}

export function chatStatus(chat) {
  if (chat.task || chat.unread) {
    const icon = element('span', chat.task ? 'agent-spinner' : 'agent-unread');
    if (chat.task?.wake) {
      icon.classList.add('is-sleeping');
      icon.textContent = 'Zz';
    }
    icon.role = 'img';
    icon.title = chat.task?.wake
      ? locale === 'zh'
        ? '休眠中'
        : 'Sleeping'
      : chat.task
        ? locale === 'zh'
          ? '运行中'
          : 'Running'
        : locale === 'zh'
          ? '未读'
          : 'Unread';
    icon.setAttribute('aria-label', icon.title);
    return icon;
  }
}
