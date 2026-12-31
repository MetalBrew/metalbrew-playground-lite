import { msg } from '../locales/index.js';

export function controllerName(task) {
  const copy = msg.createMode;
  return {
    agent: 'Agent',
    local: 'LocalBridge',
    rua: 'RUA',
    workspace: copy.workspace,
    teleop: copy.teleop,
  }[task];
}

// One current execution per robot. RUN and its settings belong to the device.
export function controlSessions({ slots, notify }) {
  const teleoperation = { id: 'teleop', app: 'teleop' };
  function assign(slot, client) {
    const previous = slot.client;
    slot.client = client;
    if (previous !== client) notify({ robot: slot.id, session: (client ?? previous).id, active: !!client });
  }

  function disableLift(slot) {
    if (slot.liftTarget == null) return;
    const {
      meta,
      context: { data },
    } = slot;
    data.ctrl[meta.lift.actuator] = data.qpos[meta.lift.qadr];
    slot.liftTarget = null;
  }

  function acquire(slot, client) {
    if (!slot || client.stopped || !client.run || slots().get(slot.id) !== slot)
      throw Error(msg.kernel.stopped);
    if (slot.client && slot.client !== client)
      throw Error(msg.kernel.controlActive + ' · ' + controllerName(slot.client.app));
    if (slot.robot?.transitioning) throw Error(msg.kernel.controlActive);
    if (slot.robot && !slot.robot.start()) throw Error(msg.kernel.awaitIdle);
    assign(slot, client);
  }

  function teleop(slot, enabled) {
    if (enabled) {
      if ((slot.client && slot.client !== teleoperation) || slot.robot.transitioning || !slot.robot.start())
        return false;
      assign(slot, teleoperation);
    } else if (slot.client === teleoperation) {
      slot.targets = undefined;
      assign(slot, null);
    }
    return true;
  }

  function endAction(slot, cancel) {
    if (slot.closing) return slot.closing;
    if (slot.running) {
      const {
        robot,
        meta,
        commands,
        position,
        context: { data },
      } = slot;
      for (const i of slot.axes) {
        if (commands[0][i] === 0) robot.hold[i] = position[i] = data.qpos[meta.qadr[i]];
        else if (slot.wroteBody) robot.hold[i] = cancel ? position[i] : commands[2][i];
      }
      slot.running = false;
      slot.axes = null;
    }
    disableLift(slot);
    slot.action = null;
    const pending = slot.remote?.stop(cancel);
    if (pending) {
      slot.closing = pending.finally(() => {
        slot.closing = null;
      });
      return slot.closing;
    }
  }

  async function release(slot, client, cancel) {
    if (!client || slot.client !== client) return;
    try {
      const pending = endAction(slot, cancel);
      if (pending) await pending;
    } finally {
      if (slot.client === client) assign(slot, null);
    }
  }

  function idle(slot) {
    slot.remote?.disconnect();
    slot.running = false;
    disableLift(slot);
    slot.action = null;
    slot.robot?.exit();
    if (slot.client) assign(slot, null);
  }
  return { acquire, teleop, endAction, release, idle, disableLift };
}
