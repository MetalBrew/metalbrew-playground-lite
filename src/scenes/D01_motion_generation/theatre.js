import { msg } from '../../locales/index.js';
import { minimaxModel } from './studio/minimax-spec.js';

const magician = 'Chinese (Mandarin)_Lyrical_Voice';
const conductor = 'male-qn-jingying';
const power = { voice: 'female-chengshu', voice_modify: { sound_effects: 'robotic' }, speed: 0.96 };
const robot = { voice: 'male-qn-qingse', pitch: 1 };

export const theatre = [
  {
    id: 'demo-vanishing-coin',
    get name() {
      return msg.motions.coin;
    },
    speechModel: minimaxModel,
    speech: [
      {
        start: 0.25,
        voice: magician,
        text: '看这里！(chuckle)猜猜，<#0.25#>哪只手？',
        speed: 1.05,
        pitch: 2,
        emotion: 'fluent',
        language_boost: 'Chinese',
      },
      {
        gap: 0.35,
        text: '(emm)左手！',
        emotion: 'surprised',
        speed: 0.95,
        vol: 0.88,
        timbre_weights: [
          { voice_id: 'female-chengshu', weight: 30 },
          { voice_id: 'female-tianmei', weight: 70 },
        ],
        voice_modify: { intensity: 16, timbre: 4, pitch: -7 },
        tone: ['左手/(zuo3)(shou3)'],
        text_normalization_mode: 'quality',
      },
      {
        gap: 0.18,
        voice: magician,
        text: '左手，<#0.28#>空的。右手，<#0.28#>也是空的！',
        emotion: 'surprised',
        speed: 1.08,
        pitch: 1,
      },
      {
        gap: 0.32,
        voice: magician,
        text: '硬币呢？<#0.42#>(chuckle)在你耳朵后面！',
        emotion: 'happy',
        speed: 0.99,
        pitch: 2,
      },
    ],
  },
  {
    id: 'demo-last-percent',
    get name() {
      return msg.motions.battery;
    },
    speechModel: minimaxModel,
    speech: [
      { start: 0.4, ...power, text: '警告。<#0.25#>剩余电量，百分之一。', emotion: 'calm' },
      {
        gap: 0.12,
        ...robot,
        text: '(gasps)等一下！<#0.23#>我还有最后一个愿望……',
        emotion: 'fearful',
        speed: 0.98,
      },
      { gap: 0.22, ...power, text: '请说。', emotion: 'calm' },
      {
        gap: 0.2,
        ...robot,
        text: '(sighs)把充电线，<#0.38#>往这边挪两厘米！',
        emotion: 'fluent',
        pitch: 2,
        speed: 0.95,
      },
    ],
  },
  {
    id: 'demo-sneeze-symphony',
    get name() {
      return msg.motions.sneeze;
    },
    speechModel: minimaxModel,
    speech: [
      {
        start: 0.5,
        voice: conductor,
        text: '(clear-throat)各位，看我的手。<#0.3#>预备！',
        emotion: 'fluent',
        pitch: -2,
        speed: 0.94,
      },
      {
        gap: 0.26,
        voice: conductor,
        text: '(inhale)一，<#0.34#>二，<#0.34#>(sneezes)哎呀！',
        emotion: 'surprised',
        speed: 0.9,
      },
      {
        gap: 0.48,
        voice: conductor,
        text: '谁把喷嚏，<#0.28#>写进谱子里了？',
        emotion: 'surprised',
        pitch: 1,
        speed: 1.08,
      },
      { gap: 0.22, voice: conductor, text: '(chuckle)从头再来！', emotion: 'happy', pitch: 2 },
    ],
  },
  {
    id: 'demo-product-launch',
    get name() {
      return msg.motions.launch;
    },
    speech: [
      {
        start: 0.45,
        text: 'Today, we <emph>change</emph> everything.',
        voice: 'EN_M1',
        style: 'neutral',
        speed: 1.15,
      },
      {
        start: 3.35,
        text: 'Introducing... the <emph>self-folding</emph> napkin.',
        voice: 'EN_M1',
        style: 'excited',
        speed: 1.2,
      },
      {
        start: 6.7,
        text: 'It folds <emph>once</emph>. Then it retires.',
        voice: 'EN_M1',
        style: 'neutral',
        speed: 1.18,
      },
      {
        start: 10,
        text: 'We call that <emph><glide -3st>innovation</glide></emph>.',
        voice: 'EN_M1',
        style: 'neutral',
        speed: 1.15,
      },
    ],
  },
  {
    id: 'demo-lottery-win',
    get name() {
      return msg.motions.lottery;
    },
    speech: [
      {
        text: 'Wait... is that my number?',
        start: 0.8,
        voice: 'EN_M1',
        style: { soft: 0.4, neutral: 0.2 },
        speed: 1.2,
        pitchRange: 1.3,
      },
      {
        text: 'I won <emph>five hundred dollars!</emph>',
        start: 3.6,
        voice: 'EN_M1',
        style: { excited: 0.7 },
        speed: 1.2,
        pitchRange: 1.4,
      },
      {
        text: "<emph>Yes!</emph> I'm rich!",
        start: 6.5,
        voice: 'EN_M1',
        style: { excited: 0.7, loud: 0.2 },
        speed: 1.2,
      },
      {
        text: 'Well... <pitch -2st>grocery rich.</pitch>',
        start: 9.2,
        voice: 'EN_M1',
        style: { neutral: 0.5, happy: 0.2 },
        speed: 1.15,
        pitchRange: 0.8,
      },
    ],
  },
  {
    id: 'demo-road-rage',
    get name() {
      return msg.motions.rage;
    },
    speech: [
      {
        text: '<pitch +1st +5st>Whoa!</pitch> <pause 170ms/> Where did <emph>you</emph> come from?',
        start: 1.55,
        voice: 'EN_M1',
        style: { excited: 0.53 },
      },
      {
        text: "Oh, <long 1.5>sure</long>, <pause 150ms/> it's <emph>your</emph> road. We're just <pitch +1st -3st>visiting</pitch>!",
        start: 4.05,
        voice: 'EN_M1',
        style: { angry: 0.5, loud: 0.32 },
        pitchRange: 1.25,
      },
      {
        text: '<rate 0.86>Okay. <pause 400ms/> <breathy 0.35><long 1.55>Breathe.</long></breathy></rate>',
        start: 7.88,
        voice: 'EN_M1',
        style: { soft: 0.63, tender: 0.23 },
      },
      {
        text: "<pitch -1st +2st>Wait.</pitch> <pause 440ms/> I'm in a <emph><pitch +2st -3st>shopping cart</pitch></emph>.",
        start: 10.55,
        voice: 'EN_M1',
        style: { neutral: 0.7, happy: 0.19 },
        pitchRange: 1.1,
      },
    ],
  },
];
