import { locale, msg } from '../../language.js';
import zhIntro from './zh/intro.md?raw';
import enIntro from './en/intro.md?raw';
import direct from './direct.md?raw';
import script from './skill.md?raw';
import motionDesign from './motion-design.md?raw';
import robotGuide from './robot.md?raw';
import breathing from './breathing.py?raw';
import relaxedIdle from './relaxed_idle.py?raw';
import relaxedIdleNatural from './relaxed_idle_natural.py?raw';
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
import { choreography } from './choreography.js';
import { theatre } from './theatre.js';
import gentle from './gentle.py?raw';
import { formatDirect } from '../../studio/direct.js';

export const intro = { zh: zhIntro, en: enIntro }[locale];
export { robotGuide };
export const skills = { script: `${script}\n${motionDesign}`, direct: `${direct}\n${motionDesign}` };
function gentleVariant(example) {
  let source;
  if (example.mode === 'direct') {
    const motion = JSON.parse(example.source);
    const { start, end, factor } = example.stretch;
    const stretch = (seconds) => {
      const active = Math.max(0, Math.min(seconds, end) - start);
      return Math.round(100 * (seconds + active * (factor - 1))) / 100;
    };
    motion.duration = stretch(motion.duration);
    for (const track of Object.values(motion.tracks)) {
      for (const point of track) point[0] = stretch(point[0]);
    }
    source = formatDirect(motion);
  } else {
    source = [example.source.trimEnd(), gentle.trim(), 'generate = gentle(generate)\n'].join('\n\n\n');
  }
  return { ...example, id: `${example.id}-gentle`, variantOf: example.id, name: msg.motions.gentle(example.name), source };
}

const featured = [
  ...theatre,
  { id: 'demo-relaxed-idle', name: msg.motions.idleFollow, source: relaxedIdle },
  { id: 'demo-relaxed-idle-natural', name: msg.motions.idleNatural, source: relaxedIdleNatural },
  { id: 'demo-basketball-shot', name: msg.motions.shot, source: basketballShot },
  { id: 'demo-ok-gesture', name: msg.motions.ok, source: okGesture },
  { id: 'demo-thumbs-up', name: msg.motions.thumbsUp, source: thumbsUp, mode: 'direct', stretch: { start: 0.55, end: 2.75, factor: 1.35 } },
  { id: 'demo-send-heart', name: msg.motions.heart, source: sendHeart },
];

export const examples = [
  ...featured,
  ...featured.map(gentleVariant),
  { id: 'demo-belly-laugh-direct', name: msg.motions.laughDirect, source: bellyLaughDirect, mode: 'direct' },
  { id: 'demo-belly-laugh', name: msg.motions.laugh, source: bellyLaugh },
  { id: 'demo-breathing', name: msg.motions.breathing, source: breathing },
  { id: 'demo-greeting', name: msg.motions.wave, source: greeting },
  { id: 'demo-sway', name: msg.motions.sway, source: sway },
  { id: 'demo-waist-circle', name: msg.motions.waist, source: waistCircle },
  { id: 'demo-walk-to-sprint', name: msg.motions.swing, source: walkToSprint },
  { id: 'demo-stand-up', name: msg.motions.stand, source: standUp },
  { id: 'demo-joint-limits', name: msg.motions.check, source: jointLimits },
  ...choreography,
];
