import intro from './intro.md?raw';
import direct from './direct.md?raw';
import script from './skill.md?raw';
import robotGuide from './robot.md?raw';
import breathing from './breathing.py?raw';
import greeting from './greeting.py?raw';
import sway from './sway.py?raw';
import waistCircle from './waist_circle.py?raw';
import walkToSprint from './walk_to_sprint.py?raw';
import standUp from './stand_up.py?raw';
import jointLimits from './joint_limits.py?raw';
import bellyLaugh from './belly_laugh.py?raw';
import okGesture from './ok_gesture.py?raw';
import basketballShot from './basketball_shot.py?raw';
import thumbsUp from './thumbs_up.json?raw';
import sendHeart from './send_heart.py?raw';
import bellyLaughDirect from './belly_laugh_direct.json?raw';

export { intro, robotGuide };
export const skills = { script, direct };
export const examples = [
  { id: 'demo-basketball-shot', name: '投篮', source: basketballShot },
  { id: 'demo-ok-gesture', name: 'OK 手势', source: okGesture },
  { id: 'demo-thumbs-up', name: '大拇哥', source: thumbsUp, mode: 'direct' },
  { id: 'demo-send-heart', name: '爱心送给你', source: sendHeart },
  { id: 'demo-belly-laugh-direct', name: '捧腹大笑（直写版）', source: bellyLaughDirect, mode: 'direct' },
  { id: 'demo-belly-laugh', name: '捧腹大笑（正常流程）', source: bellyLaugh },
  { id: 'demo-breathing', name: '舒缓呼吸', source: breathing },
  { id: 'demo-greeting', name: '挥手问候', source: greeting },
  { id: 'demo-sway', name: '律动摇摆', source: sway },
  { id: 'demo-waist-circle', name: '腰部环绕', source: waistCircle },
  { id: 'demo-walk-to-sprint', name: '走跑摆臂', source: walkToSprint },
  { id: 'demo-stand-up', name: '起身回正', source: standUp },
  { id: 'demo-joint-limits', name: '关节巡检', source: jointLimits },
];
