import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Texture } from 'three';
import loadMujoco from '@mujoco/mujoco';
import { moduleInputs, reloadPlan, trackFiles, inputsMatch } from '../../src/workspace/reload.js';
import { layout } from '../../src/workspace/layout.js';
import { mountPanel } from '../../src/sandbox/panel.js';
import { cache } from '../../src/sandbox/cache.js';
import { drawing } from '../../src/sandbox/drawing.js';
import { createRenderState, overlayLayer } from '../../src/rendering/render-state.js';
import { sharedExtension, sharedDrawing } from '../../src/rendering/shared.js';
import { visualInstance } from '../../src/rendering/templates.js';
import { loadModels, saveCompiledModel } from '../../src/simulation/engine.js';

test('static asset budgets count replacements and evict the least recently used', () => {
  const assets = cache(5);
  assets.put('a', 1, 4);
  assets.put('a', 2, 2);
  assets.put('b', 3, 3);
  assert.equal(assets.get('a'), 2);
  assets.put('c', 4, 1);
  assert.equal(assets.get('b'), undefined);
  assert.equal(assets.get('a'), 2);
  assets.put('c', 5, 9);
  assert.equal(assets.get('c'), undefined);
});

test('reloading compiled XML isolates model parameters and simulated state', async (t) => {
  const mj = await loadMujoco();
  const [model] = loadModels(mj, {
    xml: '<mujoco><worldbody><body><freejoint/><geom size=".03" mass=".2"/></body></worldbody></mujoco>',
    assets: [],
  });
  let bytes;
  saveCompiledModel(mj, model, {
    postMessage(value) {
      bytes = value;
    },
    close() {},
  });
  const data = new mj.MjData(model);
  model.body_mass[1] = 0.5;
  data.qpos[0] = 2;
  const [fresh] = loadModels(mj, bytes);
  const state = new mj.MjData(fresh);
  t.after(() => {
    for (const item of [state, fresh, data, model]) item.delete();
  });
  assert.equal(fresh.body_mass[1], 0.2);
  assert.equal(state.qpos[0], 0);
  assert.equal(mj.FS.analyzePath('/tmp/lite-model').exists, false);
});

test('project visual mutations never change the template used on next reset', async () => {
  const template = new Group();
  template.add(
    new Mesh(
      new BoxGeometry(),
      new MeshBasicMaterial({ map: new Texture({ width: 1, height: 1, data: new Uint8Array(4) }) }),
    ),
  );
  const files = new Map([['model', new Uint8Array(5)]]);
  const scene = await visualInstance('example', files, () => template);
  const mesh = scene.children[0];
  mesh.material.map.image.data[0] = 123;
  mesh.material.color.set(0xff0000);
  mesh.geometry.attributes.position.setX(0, 55);
  mesh.geometry.attributes.position.needsUpdate = true;
  assert.equal(mesh.material.color.getHex(), 0xff0000);
  assert.equal(mesh.geometry.attributes.position.getX(0), 55);
  const copy = structuredClone(files);
  const fresh = (await visualInstance('example', copy, () => assert.fail('unexpected parse'))).children[0];
  copy.get('model')[4] = 1;
  let decoded = false;
  await visualInstance('example', copy, () => {
    decoded = true;
    return template;
  });
  assert(decoded);
  assert.equal(fresh.material.color.getHex(), 0xffffff);
  assert.notEqual(fresh.geometry.attributes.position.getX(0), 55);
  assert.equal(fresh.material.map.image.data[0], 0);
  assert.notEqual(fresh.material.map, mesh.material.map);
  assert.notEqual(fresh.material.map.source, mesh.material.map.source);
});

test('shared commands are scoped, batched and never assign application properties', () => {
  const root = new Group();
  const body = new Group();
  root.add(body);
  const submit = sharedDrawing({ root, nodes: { body: () => body }, invalidate() {}, refresh() {} });
  const { visual, flush } = drawing();
  visual.draw('steam', { type: 'points', body: 1, positions: new Float32Array([1, 2, 3]), size: 0.02 });
  submit(structuredClone(flush()));
  assert.deepEqual(flush(), []);
  const points = body.children[0],
    position = points.geometry.attributes.position;
  submit([
    ['draw', 'steam', { positions: new Float32Array([4, 5, 6]), parent: null, onBeforeRender: 'test' }],
  ]);
  assert.equal(points.geometry.attributes.position, position);
  assert.equal(position.getX(0), 4);
  assert.equal(points.parent, body);
  assert.equal(typeof points.onBeforeRender, 'function');
  assert.throws(() => submit([['draw', 'x', { type: 'shader' }]]));
  assert.throws(() => submit([['draw', 'x', { type: 'points', body: '__proto__' }]]));
  assert.throws(() => submit([['draw', 'steam', { positions: new Float32Array([Infinity, 0, 0]) }]]));
  assert.throws(() => submit([['assign', '__proto__', {}]]));
  assert.equal(body.children.length, 1);
});

test('repeated dynamic draws reuse buffers and release every removed resource', () => {
  const root = new Group();
  const submit = sharedDrawing({ root, invalidate() {} });
  let disposed = 0;
  for (let i = 0; i < 100; i++) {
    submit([['draw', 'fan', { type: 'lines', positions: new Float32Array(600) }]]);
    const fan = root.children[0];
    const buffer = fan.geometry.attributes.position.array.buffer;
    for (const item of [fan.geometry, fan.material]) item.addEventListener('dispose', () => disposed++);
    submit([['draw', 'fan', { positions: new Float32Array(6) }]]);
    assert.equal(fan.geometry.attributes.position.array.buffer, buffer);
    assert.equal(fan.geometry.drawRange.count, 2);
    submit([['remove', 'fan']]);
    assert.equal(root.children.length, 0);
  }
  assert.equal(disposed, 200);
});

test('reload only replaces changed render and panel dependencies', () => {
  const files = new Map([
    ['scene/scripts/visual.js', "import { draw } from './effects/index.js';"],
    ['scene/scripts/effects/index.js', "export { draw } from './draw.js';"],
    ['scene/scripts/effects/draw.js', "import { asset } from '@lite/assets';"],
    ['scene/scripts/index.js', "import './buttons.js';"],
    ['scene/scripts/buttons.js', 'export const title = 1'],
    ['scene/assets/map.png', new Uint8Array(1)],
  ]);
  const snapshot = (rendering) => ({
    entry: { config: { rendering } },
    visualInputs: moduleInputs(files, 'visual'),
    panelInputs: moduleInputs(files, 'index'),
  });
  const original = snapshot();
  files.set('scene/scripts/physics.js', 'export const step = () => {}');
  files.set('test.py', 'print(1)');
  files.set('scene/assets/map.png', new Uint8Array(1));
  assert.deepEqual(reloadPlan(original, snapshot('shared')), { visual: false, panel: false });
  assert.deepEqual(reloadPlan(original, snapshot('private')), { visual: true, panel: false });
  files.set('scene/assets/map.png', new Uint8Array([1]));
  assert.deepEqual(reloadPlan(original, snapshot()), { visual: true, panel: false });
  const next = snapshot();
  files.delete('scene/scripts/buttons.js');
  assert.deepEqual(reloadPlan(next, snapshot()), { visual: false, panel: true });
  files.set('scene/scripts/effects/draw.js', 'export const draw = 2');
  assert.deepEqual(reloadPlan(next, snapshot()), { visual: true, panel: true });
  assert.throws(() => layout({ rendering: 'unsafe' }), /Invalid rendering mode/);
});

test('a retained home receives a fresh state object and a one-frame reset flag', (t) => {
  const detail = { querySelectorAll: () => [] };
  const root = { firstElementChild: detail, addEventListener() {} };
  const previous = globalThis.document;
  t.after(() => {
    if (previous) globalThis.document = previous;
    else delete globalThis.document;
  });
  globalThis.document = { getElementById: () => root };
  const values = [];
  const timers = new Set();
  t.after(() => timers.forEach(clearInterval));
  const update = mountPanel({}, null, {
    observe({ count }, { state, reset, signal }) {
      if (!state.timer) {
        const timer = (state.timer = setInterval(() => {}, 1000));
        timers.add(timer);
        signal.addEventListener('abort', () => {
          clearInterval(timer);
          timers.delete(timer);
        });
      }
      assert.equal(timers.size, 1);
      values.push([state.last, reset]);
      state.last = count;
    },
  });
  update({ value: { count: 1 } });
  update({ value: { count: 2 } });
  const [old] = timers;
  update({ value: { count: 0 }, reset: true });
  assert(!timers.has(old));
  update({ value: { count: 3 } });
  assert.deepEqual(values, [
    [undefined, false],
    [1, false],
    [undefined, true],
    [0, false],
  ]);
});

test('asset tracking invalidates changed, removed and newly added optional inputs only', () => {
  const original = new Map([
    ['world.xml', '<worldbody/>'],
    ['ignored.py', 'x = 1'],
  ]);
  const { files, inputs } = trackFiles(original);
  assert.equal(files.get('world.xml'), '<worldbody/>');
  assert.equal(files.has('optional.bin'), false);
  const next = new Map(original);
  next.set('ignored.py', 'x = 2');
  assert(inputsMatch(inputs, next));
  next.set('optional.bin', new Uint8Array(1));
  assert(!inputsMatch(inputs, next));
  next.delete('optional.bin');
  next.delete('world.xml');
  assert(!inputsMatch(inputs, next));
});

test('private overlay tracking skips mesh revisions until a camera preview needs them', () => {
  const scene = new Group();
  const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  scene.add(mesh);
  mesh.layers.enable(overlayLayer);
  const camera = new Group();
  camera.projectionMatrix = camera.matrix.clone();
  const state = createRenderState(scene, camera);
  const first = { ...state.update() };
  mesh.position.x = 2;
  camera.position.z = 1;
  const overlay = { ...state.update(true) };
  assert.equal(overlay.scene, first.scene);
  assert.equal(overlay.camera, first.camera + 1);
  assert.ok(overlay.overlays & (1 << overlayLayer));
  assert.equal(mesh.matrixWorld.elements[12], 2);
  mesh.layers.disable(overlayLayer);
  assert.equal(state.update(true).overlays, 0);
  assert.equal(state.update().scene, first.scene + 1);
  assert.equal(state.update().scene, first.scene + 1);
  state.dispose();
});

test('a reset waits for the newest visual snapshot and can recover after a failed update', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const gate = Promise.withResolvers();
  const frames = [];
  const effect = await sharedExtension({ root: new Group() }, async (method, frame) => {
    if (method === 'initialize') return [];
    frames.push(frame);
    if (frame.status === 1) await gate.promise;
    if (frame.status === 3) throw Error('broken visual');
    return [];
  });
  effect.update({ status: 1 });
  effect.update({ status: 2 });
  const reset = effect.update({ status: 3, reset: true });
  gate.resolve();
  await assert.rejects(reset, /broken visual/);
  assert.equal(logged.mock.callCount(), 1);
  await effect.update({ status: 4, reset: true });
  assert.deepEqual(frames.map(({ status }) => status), [1, 3, 4]);
  assert.equal(frames[2].reset, true);
  effect.dispose();
});
