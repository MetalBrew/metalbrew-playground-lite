import { msg } from '../../../locales/index.js';
import { prepareDevice } from '../../../sim2real/devices.js';
import { createRobotPanel } from '../../../sim2real/panel.js';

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
    const fingers = {};
    for (const side of info.wuji_hand2) {
      const indices = names.flatMap((name, i) => (name.startsWith(side + '/') ? [i] : []));
      if (indices.length === 20) fingers[side] = indices;
    }
    current.drives = [];
    for (const side of info.grippers) {
      const index = names.indexOf(`dm_${side}_gripper_drive_joint`);
      if (index >= 0) current.drives.push([side, index]);
    }
    const joints = names.filter((name) => info.registered_joints.includes(name));
    if (!joints.length) throw Error(msg.robot.mismatch);
    const hands = Object.fromEntries(Object.keys(fingers).map((side) => [side, { control: true }]));
    const result = await device.acquire('acquire-joints', { joints, hands, grippers: !!current.drives.length });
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
      pose[i] = result.state.joints[info.joints.indexOf(name)]?.[0];
      return i;
    });
    for (const [side, index] of current.drives) {
      const angle = result.jaws[side] ?? result.state.grippers[side]?.[0];
      if (!Number.isFinite(angle)) throw Error(msg.robot.incomplete);
      pose[index] = angle;
    }
    current.fingers = result.hands.map((side) => {
      const row = result.state.hands[side];
      if (row?.[2] || row?.[0]?.length !== 20) throw Error(row?.[2] || msg.robot.noHand);
      fingers[side].forEach((index, i) => {
        pose[index] = row[0][i];
      });
      return [side, fingers[side]];
    });
    current.command = {
      lease: current.lease,
      rows: new Array(current.axes.length),
      hands: Object.fromEntries(current.fingers.map(([side, indices]) => [side, new Array(indices.length)])),
      jaws: {},
    };
    return pose;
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
    get connected() {
      return !!device;
    },
    get tracking() {
      return real;
    },
    openConnection() {
      panel.open();
    },
    mount(interaction, host) {
      const url = new URL(location.href);
      const code = url.searchParams.get('pair')?.toUpperCase();
      const pairing = /^[A-Z0-9]{4}$/.test(code || '')
        ? { code, address: url.searchParams.get('address') }
        : null;
      if (pairing) {
        url.searchParams.delete('pair');
        url.searchParams.delete('address');
        history.replaceState(history.state, '', url);
      }
      panel = createRobotPanel({
        interaction,
        host,
        pairing,
        prepareDevice,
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
      if (document.hidden) return fail(Error(msg.robot.ended));
      const current = (action ??= { device });
      current.sequence = value.sequence;
      try {
        const pose = current.lease ? undefined : await (current.pending ??= acquire(current));
        if (action === current && current.sequence === value.sequence)
          send(type, { ...value, pose, real: true });
      } catch (error) {
        if (action === current) fail(error);
      }
    },
    frame({ sequence, positions, done }) {
      if (!action || action.sequence !== sequence || !action.lease) return;
      const { axes, fingers, drives, lease, command } = action;
      if (document.hidden || device.lease !== lease) return fail(Error(msg.robot.ended));
      if (positions.length !== model().joint_names.length) return fail(Error(msg.robot.invalidCommand));
      if (!positions.every(Number.isFinite)) return fail(Error(msg.robot.invalidCommand));
      for (let i = 0; i < axes.length; i++) command.rows[i] = positions[axes[i]];
      for (const [side, indices] of fingers) {
        const hand = command.hands[side];
        for (let i = 0; i < indices.length; i++) hand[i] = positions[indices[i]];
      }
      for (const [side, i] of drives) command.jaws[side] = positions[i];
      device.connection.command(command);
      if (done) release();
    },
    release,
    dispose,
    suspend() {
      pause();
      dispose();
    },
  };
}
