import { msg } from '../language.js';
import { createObservationScene, createRoboCamera } from './camera.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createRoboSimulation({ send, renderer, visual, config }) {
  const observationScene = createObservationScene(), camera = createRoboCamera(renderer, config.calibration.wristReference);
  const { hiddenBodies } = config.wristCamera;
  const pending = new Map(), failure = new AbortController();
  let serial = 0, disposed = false, playback, stopping;
  function reject(error) {
    failure.abort(error);
    for (const item of pending.values()) item.reject(error);
  }
  async function request(type, data = {}) {
    failure.signal.throwIfAborted();
    if (pending.has(type)) throw new Error(msg.roboapi.pending);
    const waiter = Promise.withResolvers();
    pending.set(type, waiter);
    const timer = setTimeout(() => waiter.reject(new Error(msg.roboapi.feedbackTimeout)), 5000);
    try { send(type, data); return await waiter.promise; }
    finally { clearTimeout(timer); pending.delete(type); }
  }
  function track(frame) {
    if (!playback) return;
    const sample = frame?.status.roboapi;
    if (sample?.result?.id === playback.id) playback.result = sample.result;
    else if (sample?.block === playback.id) playback.result.executedSteps = sample.steps;
  }
  function preview(sample, profile) {
    const parent = visual.scene.parent;
    observationScene.add(visual.scene);
    visual.setBodyVisibility(hiddenBodies, false);
    try { camera.render(observationScene, sample, profile); }
    finally {
      visual.setBodyVisibility(hiddenBodies, true);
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
  function stop() {
    if (failure.signal.aborted) return Promise.resolve(null);
    stopping ??= request('robo-stop').then(({ status: { roboapi: sample } }) =>
      sample.result && { ...sample, ...sample.result }).finally(() => { stopping = null; });
    return stopping;
  }
  return {
    canvas: camera.canvas,
    signal: failure.signal,
    track,
    receive(frame) { track(frame); pending.get(frame.type)?.resolve(frame); },
    reject,
    observe,
    preview,
    async read() { return (await request('robo-observe')).status.roboapi; },
    async armJudge(rule, initial) {
      const { status } = await request('robo-judge', { rule, initial });
      if (status.roboapi.judgeError) throw new Error(status.roboapi.judgeError);
    },
    stop,
    async play(actions, signal) {
      signal.throwIfAborted();
      const block = ++serial;
      playback = { id: block, result: { executedSteps: 0, status: 'interrupted' } };
      try {
        let frame = await request('robo-play', { block, actions });
        while (true) {
          const sample = frame.status.roboapi;
          if (sample.result?.id === block) return { ...sample, ...sample.result };
          if (signal.aborted) return await stop() ?? playback.result;
          await wait(60);
          if (signal.aborted) return await stop() ?? playback.result;
          frame = await request('robo-observe');
        }
      } catch (error) {
        await stop().catch(() => {});
        throw Object.assign(error, { execution: playback.result });
      } finally {
        playback = null;
      }
    },
    dispose() {
      if (disposed) return;
      send('robo-stop');
      disposed = true;
      reject(new DOMException(msg.roboapi.left, 'AbortError'));
      camera.dispose();
    },
  };
}
