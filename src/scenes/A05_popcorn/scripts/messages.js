import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  popcorn: {
    status: '装入的爆米花',
    goal: '将爆米花装入纸盒',
    done: '已完成！',
    demo: '舀起爆米花，移到纸盒上方，再转动手腕慢慢倒下。通过 XR 遥操，操作者直接带着机器人挥动铲子，一边搬运，一边调整角度，让爆米花尽量落进盒里。',
  },
};
const en = {
  popcorn: {
    status: 'Popcorn collected',
    goal: 'Fill the carton with popcorn',
    done: 'Done!',
    demo: 'Watch the XR operator guide the scoop over the carton, then turn the wrist slowly to pour as much popcorn as possible into the carton.',
  },
};
export const msg = sceneMessages(zh, en);
