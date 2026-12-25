import { msg } from '../locales/index.js';
import { prepareModel } from './devices.js';
import { initialHandAngles } from './hand-feedback.js';
import { createRobotPanel, takePairing } from './panel.js';

export function createStudioControl({ model, activate, pause, send, onError }) {
  let panel,
    device,
    action,
    real = false;

  function release() {
    const previous = action;
    action = null;
    if (previous) previous.device.release(previous.lease);
  }
  function switchMode(next) {
    if (next && device.info.controlAllowed === false) return onError(msg.robot.wifi);
    if (next !== real) {
      pause();
      real = next;
      activate(real);
    }
    panel?.updateMode(device && { real });
  }
  function fail(reason) {
    pause();
    onError(reason.message);
  }
  async function acquire(current) {
    const { device } = current,
      { info } = device;
    const { joint_names: names, home } = model();
    if (!device.model.xml) await prepareModel(device);
    if (current !== action) return;
    const fingers = {};
    for (const side of info.wuji_hand2) {
      const indices = names.flatMap((name, i) => (name.startsWith(side + '/') ? [i] : []));
      if (indices.length === 20) fingers[side] = indices;
    }
    const joints = names.filter((name) => info.registered_joints.includes(name));
    if (!joints.length) throw Error(msg.robot.mismatch);
    const hands = Object.fromEntries(Object.keys(fingers).map((side) => [side, { control: true }]));
    const result = await device.acquire(
      'acquire-joints',
      { joints, hands, stream: false },
      () => action === current,
    );
    if (current !== action) {
      device.release(result.lease);
      return;
    }
    current.lease = result.lease;
    if (device.lease !== result.lease) throw Error(msg.robot.ended);
    const pose = Array.from(home);
    current.axes = result.joints.map((name) => {
      const i = names.indexOf(name);
      if (i < 0) throw Error(msg.robot.mismatch);
      const index = info.joints.indexOf(name);
      const angle = result.state.joints[index]?.[0];
      if (!Number.isFinite(angle)) throw Error(msg.robot.incomplete + ' · ' + name);
      const [kp, kd] = info.gains[index];
      pose[i] = angle;
      return { index: i, row: [kp, kd, angle, 0, 0] };
    });
    current.fingers = result.hands.map((side) => {
      const angles = initialHandAngles(result.state, side);
      fingers[side].forEach((index, i) => {
        pose[index] = angles[i];
      });
      return [side, fingers[side]];
    });
    current.command = {
      lease: current.lease,
      rows: current.axes.map(({ row }) => row),
      hands: Object.fromEntries(current.fingers.map(([side, indices]) => [side, new Array(indices.length)])),
      jaws: {},
    };
    current.pose = pose;
    current.dynamics = { source: device.model, grippers: result.state.grippers, hands: result.hands };
  }
  function visibility() {
    if (document.hidden && real) pause();
  }
  function dispose() {
    release();
    document.removeEventListener('visibilitychange', visibility);
    panel?.dispose();
    panel = null;
  }
  return {
    get tracking() {
      return real;
    },
    openConnection() {
      panel.open();
    },
    mount(interaction, host) {
      const pairing = takePairing();
      panel = createRobotPanel({
        interaction,
        host,
        pairing,
        switchMode,
        change(next, reason, paired, activate) {
          if (device !== next && real) switchMode(false);
          device = next;
          switchMode(!!next && (activate || real));
        },
        control(event, item) {
          if (item !== device || !real) return;
          if (event.event === 'standby') switchMode(false);
          else fail(Error(event.error));
        },
      });
      panel.updateMode(device && { real });
      document.addEventListener('visibilitychange', visibility);
    },
    async run(type, value) {
      if (!real) return send(type, value);
      if (!panel) return;
      if (document.hidden) return fail(Error(msg.robot.ended));
      const current = (action ??= { device });
      current.sequence = value.sequence;
      try {
        if (!current.lease) await (current.pending ??= acquire(current));
        if (action === current && current.sequence === value.sequence) {
          send(type, { ...value, pose: current.pose, dynamics: current.dynamics, real: true });
          current.pose = current.dynamics = undefined;
        }
      } catch (error) {
        if (action === current) fail(error);
      }
    },
    frame({ sequence, positions, torque, done }) {
      if (!action || action.sequence !== sequence || !action.lease) return;
      const { axes, fingers, lease, command } = action;
      if (document.hidden || device.lease !== lease) return fail(Error(msg.robot.ended));
      for (const { index, row } of axes) {
        row[2] = positions[index];
        row[4] = torque[index];
      }
      for (const [side, indices] of fingers) {
        const hand = command.hands[side];
        for (let i = 0; i < indices.length; i++) hand[i] = positions[indices[i]];
      }
      if (done) {
        action = null;
        device.release(lease, command);
      } else device.connection.command(command);
    },
    cancelSeek() {
      if (action) action.sequence = null;
    },
    release,
    dispose,
    suspend() {
      pause();
      dispose();
    },
  };
}
