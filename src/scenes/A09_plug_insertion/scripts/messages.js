import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  plugs: {
    off: '电源关闭',
    on: '电源开启',
    empty: '空闲',
    twoPin: '已接入两脚插头',
    threePin: '已接入三脚插头',
    powered: '，已通电',
    outlet: (number, plug, power) => `${number} 号插座，${plug}${power}`,
  },
};
const en = {
  plugs: {
    off: 'Power off',
    on: 'Power on',
    empty: 'Empty',
    twoPin: 'Two-pin plug inserted',
    threePin: 'Three-pin plug inserted',
    powered: ', powered',
    outlet: (number, plug, power) => `Outlet ${number}, ${plug}${power}`,
  },
};
export const msg = sceneMessages(zh, en);
