import Comments from '@icon-park/svg/es/icons/Comments';
import Download from '@icon-park/svg/es/icons/Download';
import { zipSync } from 'fflate';
import { toBase64 } from '../authoring/base64.js';
import { arrayFile } from '../authoring/numpy.js';
import { download } from '../workspace/store.js';
import { renderFrame } from '../notebook/image-preview.js';
import { teams } from './storage.js';
import ruaGraphic from './rua/welcome.svg?raw';
import MovieBoard from '@icon-park/svg/es/icons/MovieBoard';
import Star from '@icon-park/svg/es/icons/Star';
import { Skill } from '../ui/custom-icons.js';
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
import { skills } from './skills.js';
import { element, button } from '../ui/controls.js';

const hints = {
  automation: [Terminal, '把这个例程编排成一键运行的任务', 'Turn this example into a one-click task'],
  control: [Robot, '设计一段平滑的手臂运动，解释每一步', 'Plan a smooth arm movement and explain each step'],
  experiments: [
    Experiment,
    '跑三轮仿真，找出结果不稳定的原因',
    'Run three trials and investigate what varies',
  ],
  notebook: [Book, '带我读懂这个项目，先讲能做什么', 'Give me a tour of what this project can do'],
  real: [Robot, '接入真机前，我需要检查什么？', 'What should I check before connecting a robot?'],
  scene: [Magic, '往场景里加一个可以抓取的彩色方块', 'Add a colorful block I can pick up'],
  sdk: [Book, '从 SDK 源码找出关节控制的正确用法', 'Show how to control joints using SDK examples'],
  vision: [
    Camera,
    '用独立相机看一眼，告诉我场景里有什么',
    'Look around with a private camera and describe the scene',
  ],
};
export function welcome(title, profile, input, robot, goal, addGoal) {
  const zh = locale === 'zh';
  const local = (pair) => pair[zh ? 0 : 1];
  const greetings =
    profile?.greetings.map(local) ??
    (zh
      ? ['今天，教机器人哪一招？', '灵感就位，开动吧！', '给机器人出个题？', '从一个小动作开始？']
      : [
          'What shall we teach the robot?',
          'Ready to make a move?',
          'Give the robot a challenge.',
          'What will we build today?',
        ]);
  const node = element('div', 'cr-welcome');
  const heading = goal ? element('header', '') : element('div', 'agent-greeting');
  const list = element('div', 'studio-suggestions');
  const shelf = element('div', 'agent-skills');
  const choices = robot
    ? [
        [Camera, '你面前有什么？', 'What’s in front of you?'],
        [Robot, '你现在是什么姿势？', 'What pose are you in?'],
        teams[robot.backend].available(robot)
          ? [
              Comments,
              '叫醒队友一起完成任务。',
              'Wake up your teammates and finish the task together.',
            ]
          : [
              Magic,
              '你的手边有什么？',
              'What’s near your hands?',
            ],
      ]
    : Object.values(hints);
  let next = robot ? 0 : Math.floor(Math.random() * choices.length);
  function fill(text) {
    input.value += (input.value ? ' ' : '') + text;
    input.host.dispatchEvent(new Event('draftchange'));
    input.focus();
  }
  function rotate() {
    const batch = profile?.ideas().map((pair, i) => [[MovieBoard, Magic, Star][i], ...pair]);
    const rows = Array.from({ length: 3 }, (_, i) => {
      const hint = batch?.[i] ?? choices[(next + i) % choices.length],
        text = hint[zh ? 1 : 2];
      const row = button(text, hint[0], () => fill(text), text);
      row.insertAdjacentHTML('beforeend', renderGlyph(Right, 15));
      row.style.setProperty('--delay', i * 35 + 'ms');
      return row;
    });
    list.replaceChildren(...rows);
    next = (next + 3) % choices.length;
  }
  if (robot) {
    node.classList.add('rua-welcome');
    if (goal) {
      const image = renderFrame(goal.image);
      const title = goal.title?.[locale] ?? (zh ? '仿真目标' : 'Simulation goal');
      image.firstElementChild.alt = title;
      const prompt = goal.task?.[locale] ?? goal.prompt;
      const label = zh ? '用这条提示词' : 'Use prompt';
      function demoBytes() {
        const files = {};
        for (const [key, values] of Object.entries(goal.trajectory))
          files[key + '.npy'] = arrayFile('<f4', [values.length], Float32Array.from(values));
        return zipSync(files);
      }
      function useGoal() {
        const { data, mediaType } = goal.image;
        const file = new File([data], 'goal.' + mediaType.split('/')[1], { type: mediaType });
        const items = [
          {
            id: 'sim-goal',
            file,
            original: file,
            frame: { ...goal.image, reference: { kind: 'photo', name: file.name } },
            preview: 'data:' + mediaType + ';base64,' + toBase64(data),
            goal: goal.prompt,
          },
        ];
        if (goal.trajectory)
          items.push({ id: 'sim-demo', file: new File([demoBytes()], 'demo.npz'), demo: true, goal: goal.prompt });
        addGoal(items);
        if (!input.value.includes(prompt)) fill(prompt);
        else input.focus();
      }
      node.classList.add('rua-goal');
      heading.append(
        element('h2', '', title),
        button(label, Right, useGoal, label),
      );
      node.append(image, heading, element('p', '', prompt));
      if (goal.trajectory) {
        const save = () => download('demo.npz', demoBytes());
        const count = goal.trajectory.tag_id.length;
        const name = (zh ? count + ' 帧示教' : count + ' keyframes') + ' · demo.npz';
        node.append(button(name, Download, save, name));
      }
      return node;
    }
    const art = element('div', 'rua-art');
    art.innerHTML = ruaGraphic;
    node.append(
      art,
      element('h2', '', msg.createMode.ruaTitle(robot.id)),
      element('p', 'rua-intro', msg.createMode.ruaIntro),
      list,
    );
    if (robot.backend === 'real') node.append(element('small', '', msg.createMode.ruaHint));
    rotate();
    return node;
  }
  const shuffle = button(zh ? '换一组' : 'More ideas', Refresh, rotate);
  heading.append(element('h2', '', greetings[Math.floor(Math.random() * greetings.length)]), shuffle);
  const token = (skill) => '$' + skill.id;
  if (profile) {
    shelf.classList.add('is-recommended');
    const mention = token(skills.find((skill) => skill.id === profile.skill));
    for (const [icon, label, brief] of profile.recommendations) {
      const row = button(local(label), icon, () => fill(mention + ' ' + local(brief)), local(label));
      row.title = local(brief);
      shelf.append(row);
    }
  } else {
    for (const skill of skills)
      shelf.append(button(token(skill), Skill, () => fill(token(skill) + ' '), skill[locale]));
  }
  const caption = profile ? (zh ? '推荐技能' : 'Suggested skills') : msg.createMode.skills;
  node.append(element('small', '', title), heading, list, element('small', '', caption), shelf);
  rotate();
  return node;
}
