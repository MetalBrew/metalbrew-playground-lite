import intro from './intro.md?raw';
import skill from './skill.md?raw';
import robotGuide from './robot.md?raw';
import breathing from './breathing.py?raw';
import greeting from './greeting.py?raw';
import sway from './sway.py?raw';
import waistCircle from './waist_circle.py?raw';
import walkToSprint from './walk_to_sprint.py?raw';
import standUp from './stand_up.py?raw';
import jointLimits from './joint_limits.py?raw';

export { intro, skill, robotGuide };
export const examples = [
  { id: 'demo-breathing', name: '舒缓呼吸', source: breathing },
  { id: 'demo-greeting', name: '挥手问候', source: greeting },
  { id: 'demo-sway', name: '律动摇摆', source: sway },
  { id: 'demo-waist-circle', name: '腰部环绕', source: waistCircle },
  { id: 'demo-walk-to-sprint', name: '走跑摆臂', source: walkToSprint },
  { id: 'demo-stand-up', name: '起身回正', source: standUp },
  { id: 'demo-joint-limits', name: '关节巡检', source: jointLimits },
];
