import { msg } from '../locales/index.js';

// The worker owns the session. A writer lives for one SDK call, a client for
// one workspace or chat task, and Playground until an explicit application exit.
export function controlSessions({ slots, notify, report, snapshot }) {
  function assign(slot, client) {
    const previous = slot.client;
    slot.client = client;
    if (previous !== client) notify({ robot: slot.id, session: (client ?? previous).id, active: !!client });
  }

  function available(slot) {
    return !slot.client && !slot.releasing && !slot.robot?.task;
  }

  function teleop(slot, enabled) {
    if (!enabled) return slot.robot.release('teleop');
    if (slot.robot.task === 'teleop') return true;
    return available(slot) && slot.robot.acquire('teleop');
  }

  function acquire(slot, client) {
    if (!slot || client.stopped || !client.run || slots().get(slot.id) !== slot)
      throw Error(msg.kernel.stopped);
    if (client.released?.has(slot.id) || slot.releasing || (slot.client !== client && !available(slot)))
      throw Error(msg.kernel.controlActive);
    assign(slot, client);
  }

  function interrupt(slot, keepTargets = true) {
    if (!slot.holding && (slot.remote?.active || slot.client?.interrupted)) slot.remote?.stop();
    if (slot.running) {
      slot.robot.captureHold();
      if (keepTargets && slot.positionMode && slot.wroteBody) slot.robot.hold.set(slot.commands[2]);
      const { data } = slot.context;
      slot.position = slot.meta.qadr.map((i) => data.qpos[i]);
      if (!keepTargets)
        slot.meta.hand_a.forEach((row, side) =>
          row.forEach((a, i) => {
            data.ctrl[a] = data.qpos[slot.meta.hand_q[side][i]];
          }),
        );
    }
    slot.owner = null;
    slot.running = false;
  }

  function detach(slot) {
    if (!slot.client) return;
    slot.robot?.release(slot.client.app);
    assign(slot, null);
  }

  function hold(slot, side) {
    const controller = slot.remote ?? slot.robot;
    if (slot.holding && controller.compensatedArm === side) return slot.holding;
    const pending = controller.holdPosition(side).finally(() => {
      if (slot.holding === pending) slot.holding = null;
    });
    slot.holding = pending;
    return pending;
  }

  function release(slot, client) {
    if (!client || slot.client !== client) return;
    if (slot.releasing) return slot.releasing;
    const controller = slot.remote ?? slot.robot;
    if (!controller.compensatedArm) {
      slot.remote?.stop();
      detach(slot);
      return;
    }
    // Do not advertise availability until position control has taken over.
    const pending = hold(slot, controller.compensatedArm).then(
      () => {
        if (slot.releasing !== pending) return;
        slot.releasing = null;
        detach(slot);
        snapshot();
      },
      (error) => {
        if (slot.releasing !== pending) return;
        slot.releasing = null;
        report(slot.id, error.message);
      },
    );
    slot.releasing = pending;
    return pending;
  }

  function idle(slot) {
    slot.holding = slot.releasing = null;
    interrupt(slot);
    slot.remote?.stop();
    slot.robot?.exit();
    detach(slot);
  }

  return { acquire, teleop, interrupt, hold, release, idle, assign };
}
