import MovieBoard from '@icon-park/svg/es/icons/MovieBoard';
import Star from '@icon-park/svg/es/icons/Star';
import Magic from '@icon-park/svg/es/icons/Magic';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Right from '@icon-park/svg/es/icons/ArrowRight';
import Camera from '@icon-park/svg/es/icons/Camera';
import Book from '@icon-park/svg/es/icons/BookOpen';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import Robot from '@icon-park/svg/es/icons/AssemblyLine';
import { renderGlyph } from '../ui/lite-icons.js';
import { locale, msg } from '../locales/index.js';
import { motion } from '../ui/lite-motion.js';
import { skills } from './skills.js';
import { element, button } from './controls.js';

const hints = {
  automation: [Terminal, '把这个例程编排成一键运行的任务', 'Turn this example into a one-click task'],
  control: [Robot, '设计一段平滑的手臂运动，解释每一步', 'Plan a smooth arm movement and explain each step'],
  experiments: [Experiment, '跑三轮仿真，找出结果不稳定的原因', 'Run three trials and investigate what varies'],
  notebook: [Book, '带我读懂这个项目，先讲能做什么', 'Give me a tour of what this project can do'],
  real: [Robot, '接入真机前，我需要检查什么？', 'What should I check before connecting a robot?'],
  scene: [Magic, '往场景里加一个可以抓取的彩色方块', 'Add a colorful block I can pick up'],
  sdk: [Book, '从 SDK 源码找出关节控制的正确用法', 'Show how to control joints using SDK examples'],
  vision: [Camera, '用独立相机看一眼，告诉我场景里有什么', 'Look around with a private camera and describe the scene'],
};
export function welcome(title, profile, input) {
  const zh = locale === 'zh';
  const local = pair => pair[zh ? 0 : 1];
  const greetings = profile?.greetings.map(local) ?? (zh ? ['今天，教机器人哪一招？', '灵感就位，开动吧！', '给机器人出个题？', '从一个小动作开始？']
    : ['What shall we teach the robot?', 'Ready to make a move?', 'Give the robot a challenge.', 'What will we build today?']);
  const node = element('div', 'cr-welcome');
  const heading = element('div', 'agent-greeting');
  const list = element('div', 'studio-suggestions');
  const shelf = element('div', 'agent-skills');
  const choices = Object.values(hints);
  let next = Math.floor(Math.random() * choices.length);
  function fill(text) {
    input.setRangeText((input.value ? ' ' : '') + text, input.value.length, input.value.length, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  }
  function rotate() {
    const batch = profile?.ideas().map((pair, i) => [[MovieBoard, Magic, Star][i], ...pair]);
    const rows = Array.from({ length: 3 }, (_, i) => {
      const hint = batch?.[i] ?? choices[(next + i) % choices.length], text = hint[zh ? 1 : 2];
      const row = button(text, hint[0], () => fill(text), text);
      row.insertAdjacentHTML('beforeend', renderGlyph(Right, 15));
      row.style.setProperty('--delay', i * 35 + 'ms');
      return row;
    });
    list.replaceChildren(...rows);
    next = (next + 3) % choices.length;
  }
  const shuffle = button(zh ? '换一组' : 'More ideas', Refresh, rotate);
  heading.append(element('h2', '', greetings[Math.floor(Math.random() * greetings.length)]), shuffle);
  const token = skill => '$' + (zh ? skill.zh.replaceAll(' ', '') : skill.id);
  if (profile) {
    shelf.classList.add('is-recommended');
    const mention = token(skills.find(skill => skill.id === profile.skill));
    for (const [icon, label, brief] of profile.recommendations) {
      const row = button(local(label), icon, () => fill(mention + ' ' + local(brief)), local(label));
      row.title = local(brief);
      shelf.append(row);
    }
  } else {
    for (const skill of skills) shelf.append(button(token(skill), Magic, () => fill(token(skill) + ' '), skill[locale]));
  }
  const caption = profile ? (zh ? '推荐技能' : 'Suggested skills') : msg.createMode.skills;
  node.append(element('small', '', title), heading, list, element('small', '', caption), shelf);
  rotate();
  return node;
}

export function leaveWelcome(messages) {
  const node = messages.querySelector('.cr-welcome');
  if (!node || motion.reduced()) return node?.remove();
  const { top, left, width } = node.getBoundingClientRect();
  const parent = messages.parentElement;
  const rect = parent.getBoundingClientRect();
  node.inert = true;
  Object.assign(node.style, { position: 'absolute', width: width + 'px', top: top - rect.top + 'px', left: left - rect.left + 'px', margin: '0' });
  parent.append(node);
  node.animate([{ opacity: 1 }, { opacity: 0, translate: '0 -12px', scale: .98 }], { duration: 190, easing: 'ease-out', fill: 'forwards' }).onfinish = () => node.remove();
}
