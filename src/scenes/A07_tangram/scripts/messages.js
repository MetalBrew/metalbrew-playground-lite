import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  puzzle: {
    outside: '盘外',
    demo: '把散落的五种拼板送回各自的槽位，看着简单，抓起后还得转一转、翻一翻。跟着这段 XR 演示，看看操作者如何用双手带着夹爪，把每块拼板一点点对齐、放稳。',
    gripped: '夹持中',
    settling: '静置中',
    flip: '待翻面',
    dropped: '掉落',
    onTray: '盘上',
  },
};
const en = {
  puzzle: {
    outside: 'Outside tray',
    demo: 'Watch the XR operator use both grippers to rotate, flip and align five pieces with their slots.',
    gripped: 'Gripped',
    settling: 'Settling',
    flip: 'Flip needed',
    dropped: 'Dropped',
    onTray: 'On tray',
  },
};
export const msg = sceneMessages(zh, en);
