import { msg } from '../../locales/index.js';

export default {
  validateFrame({ status }) {
    if (!Number.isFinite(status.beltSpeed)) throw new Error(msg.trajectory.frames);
  },
};
