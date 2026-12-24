import motionDesign from '../scenes/D01_motion_generation/motion-design.md?raw';
import robotGuide from '../scenes/D01_motion_generation/robot.md?raw';

const sources = import.meta.glob('./skills/*/SKILL.md', { eager: true, query: '?raw', import: 'default' });
export const skills = Object.entries(sources).map(([path, text]) => {
  const [zh, en] = text.split('\n')[0].slice(2).split(' / ');
  const id = path.split('/')[2];
  if (id === 'motion') text = [text, motionDesign, robotGuide].join('\n');
  return { id, zh, en, text };
});
export function selectSkills(selected, directory) {
  const defaultSkill = ['D01_motion_generation', 'D03_video_imitation'].includes(directory)
    ? 'motion'
    : 'rua';
  return skills.filter((s) => selected.includes(s.id) || s.id === defaultSkill);
}
