import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  ramps: {
    count: (count) => `${count} 件`,
  },
};
const en = {
  ramps: {
    count: (count) => `${count}`,
  },
};
export const msg = sceneMessages(zh, en);
