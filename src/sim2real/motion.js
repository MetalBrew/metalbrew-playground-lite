import { msg } from '../locales/index.js';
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
    if (previous?.run && previous.device.run === previous.run)
      previous.device.change('commit', { cancel: true }).catch(fail);
  }
  function switchMode(next) {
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
  async function startPlayback(current) {
    const { device } = current,
      { info } = device;
    const { joint_names: names, home } = model();
    const fingers = {};
    for (const side of info.wuji_hand2) {
      const indices = names.flatMap((name, i) => (name.startsWith(side + '/') ? [i] : []));
      if (indices.length === 20) fingers[side] = indices;
    }
    const joints = names.filter((name) => info.registered_joints.includes(name));
    if (!joints.length) throw Error(msg.robot.mismatch);
    const result = await device.enter();
    if (action !== current) return;
    current.run = result.run;
    const pose = Array.from(home);
    current.axes = joints.map((name) => {
      const i = names.indexOf(name);
      if (i < 0) throw Error(msg.robot.mismatch);
      const index = info.joints.indexOf(name);
      const angle = result.state.joints[index]?.[0];
      if (!Number.isFinite(angle)) throw Error(msg.robot.incomplete + ' · ' + name);
      pose[i] = angle;
      return { name, index: i, row: [angle] };
    });
    current.fingers = Object.keys(fingers).map((side) => {
      const angles = initialHandAngles(result.state, side);
      fingers[side].forEach((index, i) => {
        pose[index] = angles[i];
      });
      return [side, fingers[side]];
    });
    current.command = {
      run: current.run,
      rows: Object.fromEntries(current.axes.map(({ name, row }) => [name, row])),
      hands: Object.fromEntries(current.fingers.map(([side, indices]) => [side, new Array(indices.length)])),
      jaws: {},
    };
    current.pose = pose;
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
        if (!current.run) await (current.pending ??= startPlayback(current));
        if (action === current && current.sequence === value.sequence) {
          send(type, { ...value, pose: current.pose, real: true });
          current.pose = undefined;
        }
      } catch (error) {
        if (action === current) fail(error);
      }
    },
    frame({ sequence, positions, done }) {
      if (!action || action.sequence !== sequence || !action.run) return;
      const { axes, fingers, run, command } = action;
      if (document.hidden || device.run !== run) return fail(Error(msg.robot.ended));
      for (const { index, row } of axes) {
        row[0] = positions[index];
      }
      for (const [side, indices] of fingers) {
        const hand = command.hands[side];
        for (let i = 0; i < indices.length; i++) hand[i] = positions[indices[i]];
      }
      if (done) {
        action = null;
        device.change('commit', command).catch(fail);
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
