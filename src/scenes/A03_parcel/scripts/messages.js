import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  parcels: {
    status: '传送带速度',
    pause: '暂停传送带',
    start: '启动传送带',
    demo: '传送带送来纸箱和软包，抓取时机和翻面角度都得照顾到。看看操作者怎样配合双手，把现实中的动作变成机器人的一次次抓放。',
  },
};
const en = {
  parcels: {
    status: 'Belt speed',
    pause: 'Pause belt',
    start: 'Start belt',
    demo: 'Boxes and soft mailers arrive on a conveyor. Watch the operator time each grasp and coordinate both hands to turn the parcels over.',
  },
};
export const msg = sceneMessages(zh, en);
