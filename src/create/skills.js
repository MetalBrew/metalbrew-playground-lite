import motionDesign from '../scenes/D01_motion_generation/motion-design.md?raw';
import robotGuide from '../scenes/D01_motion_generation/robot.md?raw';

const sources = import.meta.glob('./skills/*/SKILL.md', { eager: true, query: '?raw', import: 'default' });
export const skills = Object.entries(sources).map(([path, text]) => {
  const [zh, en] = text.split('\n')[0].slice(2).split(' / ');
  const id = path.split('/')[2];
  if (id === 'motion') text = [text, motionDesign, robotGuide].join('\n');
  return { id, zh, en, text };
});
const triggers = {
  sdk: /sdk|api|接口|文档|函数|参数|单位/i,
  notebook: /notebook|教学|示例|例程|入门|explain|teach|单元格/i,
  control: /运动|关节|控制|手臂|夹爪|控制器|规划|move|arm|joint|grip|trajectory/i,
  vision: /拍|相机|视觉|识别|图像|观察|定位|tag|camera|image|vision/i,
  scene: /场景|物体|模型|资源库|搭建|mjcf|scene|object|mesh/i,
  experiments: /sim|仿真|测试|调试|优化|实验|test|debug|optimi|mujoco/i,
  automation: /自动|抓|放到|搬|分拣|编排|任务|完成|项目|pick|place|automat|task/i,
  real: /真机|设备|联调|real|device|connect/i,
};
export function selectSkills(prompt, selected, directory) {
  // D01 has its own player and Python runtime. Words like 节拍 and 手臂
  // should not inject camera or Notebook controller instructions into a performance.
  const studio = directory === 'D01_motion_generation';
  return skills.filter(s => selected.includes(s.id) || (studio ? s.id === 'motion' : triggers[s.id]?.test(prompt)));
}
