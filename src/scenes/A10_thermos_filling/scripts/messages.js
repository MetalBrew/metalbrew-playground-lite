import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  thermos: {
    fill: '对准漏斗后再开水，观察水量，在水溢出前关闭龙头。',
    heat: '移开漏斗，把加热棒插进水里再通电。达到沸点后断电，取出加热棒，最后旋回内塞和外盖。',
    demo: '留意双臂怎样轮流拧盖、放漏斗和扶水管。灌水时可以看着面板里的水量，放入加热棒后再跟着水温变化，看操作者何时关水和断电。',
    closed: '外盖已盖合',
    tapOff: '已关水',
    powerOff: '已断电',
    fitted: '内塞已旋入',
    boiling: '水已达沸点',
    full: '已满',
    open: '瓶口开放',
    filling: '正在出水',
    heating: '正在加热',
    powered: '已通电',
  },
};
const en = {
  thermos: {
    fill: 'Aim at the funnel, turn on the tap and watch the level. Stop before it overflows.',
    heat: 'Remove the funnel, immerse the heater and switch it on. At boiling point, switch it off and remove it, then replace the stopper and cap.',
    demo: 'Watch the arms take turns opening the thermos, placing the funnel and steadying the hose. Follow the volume and temperature to see when the operator stops filling and heating.',
    closed: 'Cap closed',
    tapOff: 'Tap off',
    powerOff: 'Power off',
    fitted: 'Stopper fitted',
    boiling: 'Boiling',
    full: 'Full',
    open: 'Open',
    filling: 'Filling',
    heating: 'Heating',
    powered: 'Powered',
  },
};
export const msg = sceneMessages(zh, en);
