import { roboTaskTimeout } from './control.js';
import { msg } from '../../locales/index.js';
import { createObservationScene, createRoboCamera } from './camera.js';

export function createRoboSimulation({ send, renderer, visual, config, onPreviewError }) {
  const observationScene = createObservationScene(), camera = createRoboCamera(renderer, config.calibration.wristReference);
  const { hiddenBodies } = config.wristCamera;
  const pending = new Map(), failure = new AbortController();
  let disposed = false, previewTask, previewFailed = false, observing = false;
  function reject(error) {
    failure.abort(error);
    for (const item of pending.values()) item.reject(error);
  }
  async function request(type, data = {}, timeout = 5000) {
    failure.signal.throwIfAborted();
    if (pending.has(type)) throw new Error(msg.roboapi.pending);
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        pending.set(type, { resolve, reject });
        timer = setTimeout(() => reject(new Error(msg.roboapi.feedbackTimeout)), timeout);
        send(type, data);
      });
    } finally { clearTimeout(timer); pending.delete(type); }
  }
  async function render(sample, profile) {
    const parent = visual.scene.parent;
    observationScene.add(visual.scene);
    visual.setBodyVisibility(hiddenBodies, false);
    try { return camera.render(observationScene, sample, profile); }
    finally {
      visual.setBodyVisibility(hiddenBodies, true);
      if (parent) parent.add(visual.scene);
      else visual.scene.removeFromParent();
    }
  }
  async function observe(signal, profile) {
    signal?.throwIfAborted();
    observing = true;
    try {
      const [frame] = await Promise.all([request('robo-observe'), previewTask]);
      signal?.throwIfAborted();
      visual.update(frame);
      const sample = frame.status.roboapi;
      await render(sample, profile);
      signal?.throwIfAborted();
      return { ...sample, image: await camera.encode() };
    } finally { observing = false; }
  }
  return {
    canvas: camera.canvas,
    signal: failure.signal,
    receive(frame) { pending.get(frame.type)?.resolve(frame); },
    reject,
    observe,
    preview(sample) {
      if (observing || previewTask || previewFailed || failure.signal.aborted) return;
      previewTask = render(sample).catch((error) => {
        previewFailed = true;
        if (!disposed) onPreviewError(error);
      }).finally(() => { previewTask = null; });
    },
    async read() { return (await request('robo-observe')).status.roboapi; },
    async armJudge(rule, initial) {
      const { status } = await request('robo-judge', { rule, initial });
      if (status.roboapi.judgeError) throw new Error(status.roboapi.judgeError);
    },
    async stop() {
      if (disposed || failure.signal.aborted) return;
      try { await request('robo-stop'); }
      catch (error) { reject(error); throw error; }
    },
    async play(actions, signal) {
      signal.throwIfAborted();
      const { result } = await request('robo-play', { actions }, roboTaskTimeout);
      return result;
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
