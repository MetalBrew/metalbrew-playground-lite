// BROWSER_BIN=/path/to/chromium node resources/notebook/reload-browser.mjs
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withPreview } from '../previews/browser.mjs';

const directory = await mkdtemp(join(tmpdir(), 'lite-reload-'));
const options = {
  root: process.cwd(),
  directory,
  port: 5196,
  path: '/?scene=A10_thermos_filling',
  viewport: { width: 1340, height: 780 },
  gpu: process.env.REVIEW_GPU,
};

async function check(call) {
  async function evaluate(fn) {
    const { result, exceptionDetails } = await call('Runtime.evaluate', {
      expression: '(' + fn + ')()',
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  await evaluate(async () => {
    const { app } = await import('/src/main.js');
    const { runtime } = await import('/src/create/host.js');
    const deadline = performance.now() + 45000;
    while (!app.ready || !runtime()?.status().ready || document.querySelector('.example-home.pending')) {
      if (performance.now() > deadline) throw Error('Workspace did not become ready');
      await new Promise(requestAnimationFrame);
    }
    const stage = app.stage;
    stage.setCamera({ position: [1.4, 1.5, 1.4], target: [0.24, 0.83, 0.02] });
    const pos = stage.camera.position.clone(),
      target = stage.controls.target.clone();
    const home = document.querySelector('.example-home');
    const viewport = document.querySelector('.private-viewport');
    let drift = 0;
    function watch() {
      if (!viewport.isConnected) return;
      drift = Math.max(
        drift,
        pos.distanceTo(stage.camera.position),
        target.distanceTo(stage.controls.target),
      );
      requestAnimationFrame(watch);
    }
    watch();
    window.reloadCheck = { app, runtime, home, viewport, drift: () => drift };
  });
  const ring = await evaluate(async () => {
    const {
      createLoadingScreen,
      setLoadingPlan,
      showLoadingSteps,
      setLoadingScreenVisible,
      finishLoadingScreen,
    } = await import('/src/ui/loading-screen.js');
    const { setLoadingProgress } = await import('/src/ui/loading-progress.js');
    const { motion } = await import('/src/ui/lite-motion.js');
    const screen = createLoadingScreen();
    screen.removeAttribute('id');
    document.body.append(screen);
    const bar = screen.querySelector('.loading-progress');
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    setLoadingScreenVisible(screen, true);
    setLoadingScreenVisible(screen, false);
    await wait(motion.loadingThreshold + 50);
    if (screen.classList.contains('visible') || screen.getAnimations().length)
      throw Error('Short load flashed');
    const steps = Array.from({ length: 7 }, (_, i) => ({ id: String(i), label: 'Step ' + i }));
    const digits = bar.querySelector('span');
    const list = screen.querySelector('ol');
    setLoadingPlan(screen, steps);
    setLoadingScreenVisible(screen, true);
    setLoadingProgress(bar, 78);
    if (digits.textContent !== '0') throw Error('Hidden progress advanced');
    const frame = () => new Promise(requestAnimationFrame);
    while (!screen.classList.contains('visible')) await frame();
    if (digits.textContent !== '0') throw Error('Skipped initial zero');
    if (!bar.getAnimations().some((a) => a.transitionProperty === 'scale')) throw Error('Missing ring entry');
    const samples = [];
    const startTime = performance.now();
    while (digits.textContent !== '95') {
      if (performance.now() - startTime > 1500) throw Error('Progress stalled');
      await frame();
      const value = Number(digits.textContent);
      if (value < samples.at(-1) || value > 95) throw Error('Non-monotonic progress');
      samples.push(value);
      const remaining = Number(bar.style.getPropertyValue('--remaining'));
      if (Math.abs(100 - remaining - value) >= 1) throw Error('Ring and digits diverged');
      if (value > 0) {
        setLoadingProgress(bar, 95);
        setLoadingProgress(bar, 7);
      }
    }
    if (!samples.some((value) => value > 0 && value < 78)) throw Error('Missing interpolation');
    showLoadingSteps(
      screen,
      steps.map((_, i) => i < 4),
    );
    await wait(320);
    if (list.querySelector('.active') !== list.children[4]) throw Error('Incorrect active step');
    const active = list.children[4].getBoundingClientRect();
    const ring = bar.getBoundingClientRect();
    if (active.left < ring.right || Math.abs(active.y + active.height / 2 - ring.y - ring.height / 2) > 1)
      throw Error('Step alignment');
    if (getComputedStyle(list.parentElement).maskImage === 'none') throw Error('Missing edge fade');
    if (ring.width !== ring.height) throw Error('Progress ring distorted');
    const start = performance.now();
    const done = Promise.withResolvers();
    finishLoadingScreen(screen, done.resolve);
    const exit = bar.getAnimations().find((a) => a.onfinish);
    const duration = exit?.effect.getComputedTiming().endTime;
    if (!exit || !list.parentElement.getAnimations().length) throw Error('Missing ring or list exit');
    while (digits.textContent !== '100' && screen.classList.contains('is-completing')) await frame();
    if (Number(getComputedStyle(bar).opacity) < 0.5 || !screen.classList.contains('is-completing'))
      throw Error('Progress hidden before 100%');
    if (list.querySelectorAll('.done').length !== steps.length) throw Error('Steps incomplete');
    await done.promise;
    const remaining = getComputedStyle(bar.querySelector('circle:last-child')).strokeDashoffset;
    screen.remove();
    return {
      digits: digits.textContent,
      remaining,
      samples,
      duration,
      elapsed: Math.round(performance.now() - start),
    };
  });
  console.log({ ring });
  assert.equal(ring.digits, '100');
  assert.equal(parseFloat(ring.remaining), 0);
  assert.ok(ring.duration > 0 && ring.duration <= 400);
  for (let i = 0; i < 4; i++) {
    const result = await evaluate(async () => {
      const { app, runtime, home, viewport, drift } = reloadCheck;
      const result = await runtime().resetScene();
      if (!result?.reloaded) throw Error(JSON.stringify(result));
      const image = await app.stage.screenshot();
      image.close();
      return home.isConnected && viewport.isConnected && !viewport.style.visibility && drift() < 1e-6;
    });
    assert.ok(result, 'Retained view or camera changed');
  }
  await evaluate(async () => {
    const { runtime, viewport, home } = reloadCheck;
    const { project, resetScene } = runtime();
    const path = 'scene/scripts/visual.js';
    const source = project.files.get(path);
    project.write(path, source + '\nexport const bad = ;', 'agent');
    const failed = await resetScene();
    if (!failed?.error || !viewport.isConnected) throw Error('Lost the working view on syntax error');
    project.write(path, source + '\n// changed', 'agent');
    const recovered = await resetScene();
    if (!recovered?.reloaded || viewport.isConnected || !home.isConnected)
      throw Error('Visual recovery failed');
    delete window.reloadCheck;
  });
  // Warm both selections before comparing like-for-like GC samples.
  async function round() {
    await evaluate(async () => {
      const { app } = await import('/src/main.js');
      for (let i = 0; i < 6; i++) await app.select(i % 2 ? 'B04_dynamics' : 'B02_joints');
    });
    await call('HeapProfiler.collectGarbage');
    const { jsEventListeners, nodes } = await call('Memory.getDOMCounters');
    const { backingStorageSize } = await call('Runtime.getHeapUsage');
    return { jsEventListeners, nodes, backingStorageSize };
  }
  const first = await round(),
    last = await round();
  console.log({ first, last });
  assert.ok(last.jsEventListeners < first.jsEventListeners + 200);
  assert.ok(last.backingStorageSize < first.backingStorageSize + 64 * 1024 ** 2);
}

try {
  await withPreview(options, check);
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
