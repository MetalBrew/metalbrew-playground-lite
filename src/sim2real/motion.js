import { createRobotPanel } from './panel.js';

export function createMotionStream(onConnectionChange) {
  let panel, connection, sequence = 0;

  return {
    get connected() { return !!connection; },
    mount(interaction) {
      panel = createRobotPanel({ interaction, motion: true, change(device) {
        connection = device?.connection;
        sequence = 0;
        onConnectionChange(!!connection);
      } });
    },
    send(joints, positions, playing, sampled_ms = performance.now()) {
      connection?.command({ sequence: ++sequence, sampled_ms, joints, positions, playing });
    },
    dispose() { connection = null; panel?.dispose(); },
  };
}
