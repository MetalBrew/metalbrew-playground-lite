export default {
  validateFrame({ status }, { msg }) {
    if (!Number.isFinite(status.beltSpeed)) throw new Error(msg.trajectory.frames);
  },
};
