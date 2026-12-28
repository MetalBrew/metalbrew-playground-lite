import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resetLoadingProgress,
  setLoadingProgress,
  startLoadingProgress,
  stopLoadingProgress,
} from '../../src/ui/loading-progress.js';
import { motion } from '../../src/ui/lite-motion.js';

test('progress starts at zero, catches up without reversing and cancels on reset or hide', (t) => {
  let time = 0;
  let id = 0;
  const frames = new Map();
  const globals = {
    document: {
      timeline: {
        get currentTime() {
          return time;
        },
      },
    },
    requestAnimationFrame: (fn) => {
      frames.set(++id, fn);
      return id;
    },
    cancelAnimationFrame: (key) => frames.delete(key),
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = globalThis[name];
    globalThis[name] = value;
    t.after(() => {
      if (previous === undefined) delete globalThis[name];
      else globalThis[name] = previous;
    });
  }
  t.mock.method(motion, 'reduced', () => false);
  function advance(ms) {
    time += ms;
    const callbacks = [...frames.values()];
    frames.clear();
    for (const fn of callbacks) fn(time);
  }
  const digits = {};
  const bar = {
    dataset: { loaded: 10, total: 12 },
    style: {
      setProperty(name, value) {
        this[name] = value;
      },
    },
    querySelector: () => digits,
    setAttribute(name, value) {
      this[name] = value;
    },
    removeAttribute(name) {
      delete this[name];
    },
  };
  resetLoadingProgress(bar, 'Example');
  setLoadingProgress(bar, 77.6);
  assert.equal(bar.ariaValueNow, '77');
  assert.equal(digits.textContent, '0');
  assert.equal(frames.size, 0);
  startLoadingProgress(bar);
  advance(16);
  assert.equal(digits.textContent, '0');
  advance(64);
  const first = Number(digits.textContent);
  assert.ok(first > 0 && first < 77);
  assert.equal(first, Math.floor(100 - bar.style['--remaining']));
  setLoadingProgress(bar, 12);
  setLoadingProgress(bar, NaN);
  assert.equal(bar.ariaValueNow, '77');
  for (let i = 78; i < 98; i++) {
    const before = Number(digits.textContent);
    setLoadingProgress(bar, i);
    assert.equal(frames.size, 1);
    advance(16);
    assert.ok(Number(digits.textContent) > before);
  }
  let reached = false;
  setLoadingProgress(bar, 101, (value) => {
    reached = value === 100;
  });
  assert.equal(reached, false);
  advance(motion.loadingFinish);
  assert.equal(reached, true);
  assert.equal(digits.textContent, '100');
  assert.equal(bar.style['--remaining'], 0);
  assert.equal(frames.size, 0);
  resetLoadingProgress(bar, 'Demo');
  assert.equal(bar.ariaValueNow, '0');
  assert.equal(bar['aria-label'], 'Demo');
  assert.deepEqual(bar.dataset, {});
  assert.equal(bar.style['--remaining'], 100);
  setLoadingProgress(bar, 100, () => assert.fail('Stale completion'));
  resetLoadingProgress(bar, 'Canceled');
  advance(500);
  assert.equal(digits.textContent, '0');
  setLoadingProgress(bar, 50);
  stopLoadingProgress(bar);
  assert.equal(frames.size, 0);
});
