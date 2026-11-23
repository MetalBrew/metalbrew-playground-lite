import { createObservationScene, createRoboCamera } from './camera.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createRoboSimulation({ send, renderer, visual }) {
  const observationScene = createObservationScene(), camera = createRoboCamera(renderer);
  const pending = new Map();
  let serial = 0, disposed = false;
  function reject(error) { for (const item of pending.values()) item.reject(error); }
  async function request(type, data = {}) {
    if (disposed) throw new DOMException('RoboAPI 场景已离开', 'AbortError');
    if (pending.has(type)) throw new Error('RoboAPI 仿真请求尚未结束');
    const waiter = Promise.withResolvers();
    pending.set(type, waiter);
    const timer = setTimeout(() => waiter.reject(new Error('RoboAPI 仿真反馈超时')), 5000);
    try { send(type, data); return await waiter.promise; }
    finally { clearTimeout(timer); pending.delete(type); }
  }
  function preview(sample, profile) {
    const parent = visual.scene.parent;
    observationScene.add(visual.scene);
    try { camera.render(observationScene, sample, profile); }
    finally {
      if (parent) parent.add(visual.scene);
      else visual.scene.removeFromParent();
    }
  }
  async function observe(signal, profile) {
    signal?.throwIfAborted();
    const frame = await request('robo-observe');
    signal?.throwIfAborted();
    visual.update(frame);
    const sample = frame.status.roboapi;
    preview(sample, profile);
    return { ...sample, image: camera.encode() };
  }
  async function stop() {
    if (disposed) return null;
    const { status: { roboapi: sample } } = await request('robo-stop');
    return sample.result && { ...sample, ...sample.result };
  }
  return {
    canvas: camera.canvas,
    receive(frame) { pending.get(frame.type)?.resolve(frame); },
    reject,
    observe,
    preview,
    async read() { return (await request('robo-observe')).status.roboapi; },
    stop,
    async play(actions, signal) {
      signal?.throwIfAborted();
      const block = ++serial;
      const { status: { roboapi: initial } } = await request('robo-play', { block, actions });
      if (initial.result?.id === block) return { ...initial, ...initial.result };
      while (!disposed) {
        if (signal?.aborted) return await stop();
        await wait(60);
        if (signal?.aborted) return await stop();
        const { status: { roboapi: sample } } = await request('robo-observe');
        if (sample.result?.id === block) return { ...sample, ...sample.result };
      }
      throw new DOMException('RoboAPI 场景已离开', 'AbortError');
    },
    dispose() {
      if (disposed) return;
      send('robo-stop');
      disposed = true;
      reject(new DOMException('RoboAPI 场景已离开', 'AbortError'));
      camera.dispose();
    },
  };
}
