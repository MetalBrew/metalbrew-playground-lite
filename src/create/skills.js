import motionDesign from '../scenes/D01_motion_generation/motion-design.md?raw';
import robotGuide from '../scenes/D01_motion_generation/robot.md?raw';

const sources = import.meta.glob('./skills/*/*.md', { eager: true, query: '?raw', import: 'default' });
const guides = Object.entries(sources)
  .filter(([path]) => path.endsWith('/SKILL.md'))
  .map(([path, source]) => {
    const [zh, en] = source.split('\n')[0].slice(2).split(' / ');
    const id = path.split('/')[2];
    function render(enabled) {
      return source.replace(/<!-- (\w+) -->/g, (_, key) => {
        if (enabled && !enabled.has(key)) return '';
        const part = sources['./skills/' + id + '/' + key + '.md'];
        return key === 'studio' ? [part, motionDesign, robotGuide].join('\n') : part;
      });
    }
    return { id, zh, en, render, text: render() };
  });

export const skills = guides.filter((s) => s.id !== 'rua');
export const ruaGuide = guides.find((s) => s.id === 'rua');

export const skillGroups = {
  automation: ['simulation', 'files'],
  control: ['devices', 'simulation'],
  experiments: ['simulation'],
  motion: ['video', 'simulation'],
  real: ['devices', 'cameras'],
  scene: ['simulation', 'devices', 'files', 'web'],
  vision: ['simulation', 'cameras'],
  workshop: ['workshop', 'simulation', 'devices', 'files'],
};

export function selectSkills(selected, motion) {
  return skills.filter((s) => selected.includes(s.id) || (motion && s.id === 'motion'));
}
