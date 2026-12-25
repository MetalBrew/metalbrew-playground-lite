import { msg } from '../../locales/index.js';
import zhIntro from './ui/home_zh.html?raw';
import enIntro from './ui/home_en.html?raw';
import { performances } from './performances.js';
import { theatre } from './theatre.js';

export const intro = { zh: zhIntro, en: enIntro };
const basics = [
  {
    id: 'demo-load-shoulders',
    get name() {
      return msg.motions.loadShoulders;
    },
  },
  {
    id: 'demo-load-elbows',
    get name() {
      return msg.motions.loadElbows;
    },
  },
  {
    id: 'demo-load-waist',
    get name() {
      return msg.motions.loadWaist;
    },
  },
  {
    id: 'demo-relaxed-idle',
    get name() {
      return msg.motions.idle;
    },
  },
  {
    id: 'demo-breathing-clamp',
    get name() {
      return msg.motions.clamp;
    },
  },
  {
    id: 'demo-breathing-desk',
    get name() {
      return msg.motions.desk;
    },
  },
];
const gestures = [
  {
    id: 'demo-cheer',
    get name() {
      return msg.motions.cheer;
    },
  },
  {
    id: 'demo-peekaboo',
    get name() {
      return msg.motions.peekaboo;
    },
  },
  {
    id: 'demo-stretch',
    get name() {
      return msg.motions.stretch;
    },
  },
  {
    id: 'demo-sneeze',
    get name() {
      return msg.motions.achoo;
    },
  },
  {
    id: 'demo-basketball-shot',
    get name() {
      return msg.motions.shot;
    },
    effects: [
      [0.95, 155, 57, 0.17, 0.08],
      [1.97, 174, 66, 0.14, 0.09],
      [4.72, 310, 810, 0.33, 0.74],
      [6.55, 710, 140, 0.32, 0.94],
      [7.32, 150, 58, 0.18, 0.14],
    ],
  },
  {
    id: 'demo-ok-gesture',
    get name() {
      return msg.motions.ok;
    },
    effects: [
      [1.92, 784, 784, 0.26],
      [2.1, 1175, 1175, 0.44],
      [2.62, 1568, 1568, 0.26],
    ],
  },
  {
    id: 'demo-thumbs-up',
    get name() {
      return msg.motions.thumbsUp;
    },
    effects: [
      [1.48, 330, 660, 0.19],
      [1.77, 494, 988, 0.22],
      [3.5, 988, 988, 0.32],
    ],
  },
  {
    id: 'demo-send-heart',
    get name() {
      return msg.motions.heart;
    },
    effects: [
      [2.1, 128, 65, 0.22],
      [2.38, 115, 56, 0.21],
      [3.76, 523, 523, 0.44],
      [3.96, 659, 659, 0.44],
      [4.16, 784, 784, 0.65],
    ],
  },
  {
    id: 'demo-belly-laugh',
    get name() {
      return msg.motions.laugh;
    },
    effects: [
      [1.92, 300, 143, 0.21, 0.18],
      [2.31, 300, 143, 0.21, 0.18],
      [2.71, 300, 143, 0.21, 0.18],
      [3.51, 300, 143, 0.21, 0.18],
      [3.85, 300, 143, 0.21, 0.18],
      [4.19, 300, 143, 0.21, 0.18],
      [4.57, 300, 143, 0.21, 0.18],
      [5.44, 300, 143, 0.21, 0.18],
    ],
  },
  {
    id: 'demo-greeting',
    get name() {
      return msg.motions.wave;
    },
  },
  {
    id: 'demo-greeting-left',
    get name() {
      return msg.motions.waveLeft;
    },
  },
];
const movement = [
  {
    id: 'demo-sway',
    get name() {
      return msg.motions.sway;
    },
  },
  {
    id: 'demo-waist-circle',
    get name() {
      return msg.motions.waist;
    },
  },
  {
    id: 'demo-waist-circle-left',
    get name() {
      return msg.motions.waistLeft;
    },
  },
  {
    id: 'demo-walk-to-sprint',
    get name() {
      return msg.motions.swing;
    },
  },
  {
    id: 'demo-stand-up',
    get name() {
      return msg.motions.stand;
    },
  },
  {
    id: 'demo-stand-up-back',
    get name() {
      return msg.motions.standBack;
    },
  },
  {
    id: 'demo-stand-up-left',
    get name() {
      return msg.motions.standLeft;
    },
  },
  {
    id: 'demo-stand-up-right',
    get name() {
      return msg.motions.standRight;
    },
  },
  {
    id: 'demo-joint-limits',
    get name() {
      return msg.motions.check;
    },
  },
  {
    id: 'demo-joint-limits-left',
    get name() {
      return msg.motions.checkLeft;
    },
  },
];
const shows = [
  {
    id: 'demo-meteor-catch',
    get name() {
      return msg.motions.star;
    },
    effects: [
      [1.63, 1760, 1760, 0.42, 0.015],
      [2.98, 1319, 1319, 0.42, 0.015],
      [4.22, 988, 988, 0.42, 0.015],
      [5.3, 659, 659, 0.42, 0.015],
      [6.33, 440, 440, 0.42, 0.015],
      [7.76, 880, 880, 0.42, 0.015],
    ],
  },
  {
    id: 'demo-neon-drum-fill',
    get name() {
      return msg.motions.drums;
    },
    effects: [
      [1.27, 142, 64, 0.16, 0.15],
      [2.11, 220, 99, 0.16, 0.15],
      [2.91, 120, 54, 0.16, 0.15],
      [3.7, 260, 117, 0.16, 0.15],
      [4.52, 135, 61, 0.16, 0.15],
      [5.49, 220, 99, 0.16, 0.15],
      [6.49, 135, 61, 0.16, 0.15],
      [7.31, 105, 47, 0.16, 0.15],
    ],
  },
  {
    id: 'demo-roller-coaster-drop',
    get name() {
      return msg.motions.dive;
    },
    effects: [
      [1.35, 330, 330, 0.42, 0.015],
      [2.6, 440, 440, 0.42, 0.015],
      [3.87, 660, 660, 0.42, 0.015],
      [5.17, 880, 880, 0.42, 0.015],
      [6.14, 554, 554, 0.42, 0.015],
      [7.25, 330, 330, 0.42, 0.015],
      [8.22, 165, 165, 0.42, 0.015],
    ],
  },
  {
    id: 'demo-ribbon-fountain',
    get name() {
      return msg.motions.ribbon;
    },
    effects: [
      [1.12, 440, 695, 0.27, 0.14],
      [2.15, 659, 1041, 0.27, 0.14],
      [3.22, 880, 1390, 0.27, 0.14],
      [4.18, 659, 1041, 0.27, 0.14],
      [5.11, 494, 781, 0.27, 0.14],
      [6.11, 740, 1169, 0.27, 0.14],
      [7.07, 988, 1561, 0.27, 0.14],
    ],
  },
  {
    id: 'demo-wind-up-mech',
    get name() {
      return msg.motions.mech;
    },
    effects: [
      [1.4, 180, 81, 0.16, 0.15],
      [2.47, 242, 109, 0.16, 0.15],
      [3.51, 180, 81, 0.16, 0.15],
      [4.54, 242, 109, 0.16, 0.15],
      [5.6, 180, 81, 0.16, 0.15],
      [6.85, 242, 109, 0.16, 0.15],
      [7.91, 360, 162, 0.16, 0.15],
      [8.96, 120, 54, 0.16, 0.15],
    ],
  },
  {
    id: 'demo-invisible-orbit',
    get name() {
      return msg.motions.planet;
    },
    effects: [
      [1.68, 220, 220, 0.42, 0.015],
      [2.95, 330, 330, 0.42, 0.015],
      [4.19, 494, 494, 0.42, 0.015],
      [5.45, 440, 440, 0.42, 0.015],
      [6.61, 330, 330, 0.42, 0.015],
      [7.79, 220, 220, 0.42, 0.015],
      [9.03, 165, 165, 0.42, 0.015],
    ],
  },
  {
    id: 'demo-storm-window',
    get name() {
      return msg.motions.storm;
    },
    effects: [
      [1.39, 120, 38, 0.4, 0.84],
      [2.47, 79, 25, 0.4, 0.84],
      [3.69, 130, 42, 0.4, 0.84],
      [4.92, 70, 22, 0.4, 0.84],
      [6.14, 105, 34, 0.4, 0.84],
      [7.39, 66, 21, 0.4, 0.84],
      [8.53, 110, 35, 0.4, 0.84],
    ],
  },
  {
    id: 'demo-finger-light-show',
    get name() {
      return msg.motions.lights;
    },
    effects: [
      [1.52, 784, 784, 0.42, 0.015],
      [2.55, 988, 988, 0.42, 0.015],
      [3.52, 1175, 1175, 0.42, 0.015],
      [4.53, 1568, 1568, 0.42, 0.015],
      [5.56, 1175, 1175, 0.42, 0.015],
      [6.59, 988, 988, 0.42, 0.015],
      [7.62, 784, 784, 0.42, 0.015],
      [8.65, 1568, 1568, 0.42, 0.015],
    ],
  },
  {
    id: 'demo-alien-broadcast',
    get name() {
      return msg.motions.radio;
    },
    effects: [
      [1.78, 480, 758, 0.27, 0.14],
      [3.16, 720, 1138, 0.27, 0.14],
      [4.56, 480, 758, 0.27, 0.14],
      [5.92, 960, 1517, 0.27, 0.14],
      [7.29, 720, 1138, 0.27, 0.14],
      [8.69, 480, 758, 0.27, 0.14],
      [10.05, 960, 1517, 0.27, 0.14],
    ],
  },
  {
    id: 'demo-juggling-comets',
    get name() {
      return msg.motions.comets;
    },
    effects: [
      [1.58, 523, 523, 0.42, 0.015],
      [2.74, 659, 659, 0.42, 0.015],
      [3.95, 784, 784, 0.42, 0.015],
      [5.18, 659, 659, 0.42, 0.015],
      [6.38, 523, 523, 0.42, 0.015],
      [7.67, 659, 659, 0.42, 0.015],
      [9.02, 784, 784, 0.42, 0.015],
    ],
  },
  {
    id: 'demo-magic-portal',
    get name() {
      return msg.motions.portal;
    },
    effects: [
      [1.55, 196, 310, 0.27, 0.14],
      [2.62, 247, 390, 0.27, 0.14],
      [3.9, 392, 619, 0.27, 0.14],
      [5.02, 494, 781, 0.27, 0.14],
      [6.22, 784, 1239, 0.27, 0.14],
      [7.41, 988, 1561, 0.27, 0.14],
      [8.6, 1568, 2477, 0.27, 0.14],
    ],
  },
  {
    id: 'demo-paint-aurora',
    get name() {
      return msg.motions.aurora;
    },
    effects: [
      [1.32, 330, 330, 0.42, 0.015],
      [2.56, 392, 392, 0.42, 0.015],
      [3.79, 494, 494, 0.42, 0.015],
      [5.09, 588, 588, 0.42, 0.015],
      [6.34, 740, 740, 0.42, 0.015],
      [7.52, 880, 880, 0.42, 0.015],
      [8.59, 988, 988, 0.42, 0.015],
    ],
  },
  {
    id: 'demo-coffee-rush',
    get name() {
      return msg.motions.coffee;
    },
    effects: [
      [1.45, 175, 79, 0.16, 0.15],
      [2.49, 190, 86, 0.16, 0.15],
      [3.39, 175, 79, 0.16, 0.15],
      [4.29, 190, 86, 0.16, 0.15],
      [5.19, 175, 79, 0.16, 0.15],
      [6.42, 265, 119, 0.16, 0.15],
      [7.54, 396, 178, 0.16, 0.15],
      [8.62, 528, 238, 0.16, 0.15],
    ],
  },
  {
    id: 'demo-ghost-orchestra',
    get name() {
      return msg.motions.orchestra;
    },
    effects: [
      [1.43, 294, 294, 0.42, 0.015],
      [2.48, 349, 349, 0.42, 0.015],
      [3.51, 440, 440, 0.42, 0.015],
      [4.55, 523, 523, 0.42, 0.015],
      [5.58, 698, 698, 0.42, 0.015],
      [6.79, 880, 880, 0.42, 0.015],
      [7.91, 698, 698, 0.42, 0.015],
      [8.96, 588, 588, 0.42, 0.015],
    ],
  },
  {
    id: 'demo-zero-gravity-swim',
    get name() {
      return msg.motions.swimming;
    },
    effects: [
      [1.87, 262, 84, 0.4, 0.84],
      [3.22, 392, 125, 0.4, 0.84],
      [4.67, 330, 106, 0.4, 0.84],
      [6.18, 494, 158, 0.4, 0.84],
      [7.63, 392, 125, 0.4, 0.84],
      [9.05, 587, 188, 0.4, 0.84],
      [10.33, 523, 167, 0.4, 0.84],
    ],
  },
  {
    id: 'demo-firework-countdown',
    get name() {
      return msg.motions.fireworks;
    },
    effects: [
      [1.7, 440, 440, 0.42, 0.015],
      [2.86, 554, 554, 0.42, 0.015],
      [4.02, 659, 659, 0.42, 0.015],
      [5.18, 880, 880, 0.42, 0.015],
      [6.63, 136, 49, 0.42, 0.68],
      [8.0, 145, 49, 0.42, 0.68],
      [9.24, 167, 49, 0.42, 0.68],
      [10.55, 110, 49, 0.42, 0.68],
    ],
  },
  {
    id: 'demo-curtain-call',
    get name() {
      return msg.motions.curtain;
    },
    effects: [
      [1.41, 262, 262, 0.42, 0.015],
      [2.65, 330, 330, 0.42, 0.015],
      [3.76, 392, 392, 0.42, 0.015],
      [5.0, 523, 523, 0.42, 0.015],
      [6.22, 392, 392, 0.42, 0.015],
      [7.37, 494, 494, 0.42, 0.015],
      [8.48, 587, 587, 0.42, 0.015],
      [9.63, 784, 784, 0.42, 0.015],
    ],
  },
];

export const examples = [...performances, ...theatre];
for (const [group, items] of Object.entries({ basics, gestures, movement, shows })) {
  for (const item of items) {
    item.group = group;
    examples.push(item);
  }
}
