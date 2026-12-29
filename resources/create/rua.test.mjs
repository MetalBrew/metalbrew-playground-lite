import { ruaCapabilities } from '../../src/workspace/rua-capabilities.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  activityFlow,
  completeMotion,
  describeAction,
  drivesRobot,
  recordActivity,
  finishActivity,
} from '../../src/create/rua/activity.js';
import { createHarness } from '../../src/create/rua/harness.js';
import { fetchResource, searchAvailable } from '../../src/create/web.js';
import { visualLayer } from '../../src/workspace/visual.js';

test('Serial reachability checks keep their individual feedback and never drive hardware', () => {
  const call = {};
  for (let i = 0; i < 40; i++) {
    recordActivity(call, { method: 'goto', args: { dry_run: true } });
    recordActivity(call, { done: true, failed: i >= 19 });
  }
  recordActivity(call, { method: 'goto', args: {} });
  assert.equal(call.steps.length, 41);
  assert.equal(call.steps.filter((s) => s.failed).length, 21);
  assert.equal(call.steps.filter(drivesRobot).length, 1);
  assert.equal(drivesRobot({ method: 'look' }), false);
  assert.equal(drivesRobot({ method: 'write_chain' }), true);
  assert.equal(drivesRobot({ method: 'launch' }), true);
  assert.equal(drivesRobot({ method: 'lift' }), true);
});

test('RUA activity presents measured arguments and distinguishes a preview from motion', () => {
  const label = (method, args, language = 'zh') => describeAction({ method, args }, language);
  assert.deepEqual(label('look', { cam: 'all' }), ['观察环境', 'camera', '全部相机']);
  assert.equal(label('camera', { cam: 'main/right_wrist_camera' }, 'en')[2], 'Right wrist camera');
  assert.deepEqual(label('goto', { by: [0, 0, -0.025], side: 'left', dry_run: true }), [
    '预演移动左臂',
    'move',
    '下降 2.5 cm',
  ]);
  assert.equal(
    label('goto', { xyz: [0.3, 0, 0.2], by: [0, 0, 0.08], grip: 'open' })[2],
    'XYZ · 30, 0, 28 cm · 张开夹爪',
  );
  assert.equal(label('arc', { angle: -30 })[2], '-30°');
  assert.equal(label('gripper', { opening: 0.032 })[2], '32 mm');
  assert.equal(label('gripper', { opening: 'close' })[0], '闭合右夹爪');
  assert.equal(label('write', { count: 20 })[2], '20 个关节');
  assert.deepEqual(label('launch', { action: 'goto' }), ['移动机械臂', 'move']);
  assert.deepEqual(
    label('launch', { action: 'goto', params: { side: 'left', by: [0, 0, 0.05] } }),
    ['移动左臂', 'move', '抬升 5 cm'],
  );
  assert.deepEqual(
    label('launch', { action: 'write', params: { head: { head_pitch_joint: 1.1 } } }, 'en'),
    ['Turn head', 'robot', 'Pitch 63.03°'],
  );
  assert.equal(label('unknown'), undefined);
});

test('RUA timeline separates Python errors, caught errors and interrupted calls', () => {
  const call = { failed: true };
  recordActivity(call, { method: 'wait', args: { seconds: -1 } });
  recordActivity(call, { done: true, failed: true, error: 'invalid time' });
  recordActivity(call, { method: 'state' });
  recordActivity(call, { done: true });
  finishActivity(call);
  assert.deepEqual(
    call.steps.map((s) => [s.method, !!s.failed]),
    [
      ['wait', true],
      ['state', false],
      ['python', true],
    ],
  );
  const interrupted = { failed: true, steps: [{ method: 'goto' }] };
  finishActivity(interrupted);
  assert.deepEqual(interrupted.steps, [{ method: 'goto', failed: true }]);
});

function timeline() {
  const rows = new Set();
  const append = activityFlow(() => {
    const row = {
      entries: [],
      count: 0,
      failed: 0,
      remove: () => rows.delete(row),
      paint(source) {
        row.source = source;
      },
    };
    rows.add(row);
    return row;
  });
  return { rows, append };
}

test('RUA promotes the source row in place and keeps serial actions separate between paints and cells', () => {
  const { rows, append } = timeline();
  const call = { code: 'robot.mon' };
  const paint = append(call);
  assert.deepEqual(paint(), { count: 0, failed: 0, state: 'executing' });
  const [first] = rows;
  assert.equal(first.source, call.code);
  call.code = 'robot.monitor()\nrobot.st';
  recordActivity(call, { method: 'monitor', sourceEnd: 16 });
  paint();
  assert.equal(first.source, undefined);
  assert.equal(first.entries[0].step.method, 'monitor');
  assert.equal([...rows][1].source, 'robot.st');
  recordActivity(call, { done: true });
  recordActivity(call, { method: 'state' });
  recordActivity(call, { done: true });
  for (let i = 0; i < 120; i++) {
    recordActivity(call, { method: 'monitor', args: { timeout: i } });
    if (i % 3 === 0) assert.equal(paint().count, 0);
    recordActivity(call, { done: true, failed: i === 30, result: i });
  }
  call.result = 'OK';
  assert.deepEqual(paint(), { count: 0, failed: 0, state: 'thinking' });
  assert.equal(rows.size, 122);
  assert.equal([...rows][32].entries[0].step.result, 30);
  append({ result: 'OK', steps: [{ method: 'monitor', done: true }] })();
  assert.equal(rows.size, 123);
  assert.deepEqual(append({ result: 'Traceback', failed: true })(), {
    count: 0,
    failed: 0,
    state: 'thinking',
  });
});

test('RUA distinguishes explicit waits from model thinking and prioritizes concurrent motion', () => {
  const { append } = timeline();
  for (const method of ['wait', 'sleep', 'wait_for']) {
    const call = { code: method + '()' };
    const paint = append(call);
    assert.equal(paint().state, 'executing');
    recordActivity(call, { method });
    assert.equal(paint().state, 'waiting');
    recordActivity(call, { done: true });
    call.result = 'OK';
    assert.equal(paint().state, 'thinking');
  }
  const motion = { method: 'launch', motion: 'running', done: true };
  const refresh = append({ steps: [motion], result: 'submitted' });
  refresh();
  const call = { steps: [{ method: 'wait_for', concurrent: true }] };
  assert.equal(append(call)().state, 'executing');
  completeMotion(motion, { motion: 'completed', time: 1.382, elapsed: 1.1 });
  assert.equal(motion.start, 0.282);
  assert.equal(refresh().state, 'waiting');
});

test('A repeated batch folds across streamed updates, preserving results and separate commands on replay', () => {
  const { rows, append } = timeline();
  const call = { code: 'for i in range(120): robot.state()' };
  const paint = append(call);
  for (let i = 0; i < 120; i++) {
    recordActivity(call, { method: 'state', sourceEnd: call.code.length });
    assert.equal(paint().count, 0);
    recordActivity(call, { done: true, failed: i === 30, result: i });
    paint();
  }
  const [first] = rows;
  assert.equal(rows.size, 1);
  assert.equal(first.entries[30].step.result, 30);
  assert.equal(first.failed, 1);
  for (const step of [
    { method: 'state', sourceEnd: 55 },
    { method: 'goto', sourceEnd: 55, args: { dry_run: true } },
    { method: 'goto', action: 'A1.1', sourceEnd: 55 },
  ])
    recordActivity(call, step);
  call.result = 'OK';
  assert.deepEqual(paint(), { count: 1, failed: 0, state: 'thinking' });
  assert.equal(rows.size, 4);
  const history = timeline();
  assert.deepEqual(history.append(call)(), paint());
  assert.equal(history.rows.size, 4);
  assert.deepEqual(
    [...history.rows].map((r) => !!r.robot),
    [false, false, false, true],
  );
});

test('A delayed join stays with its motion, even across a review and thousands of projections', () => {
  const { rows, append } = timeline();
  const invalid = { method: 'launch', failed: true, done: true };
  assert.equal(append({ result: 'Invalid arguments', steps: [invalid] })().count, 0);
  const motion = { method: 'launch', motion: 'running', done: true };
  const refresh = append({ result: 'submitted', steps: [motion] });
  refresh();
  const steps = Array.from({ length: 10010 }, () => ({ method: 'to_world', sourceEnd: 1, done: true }));
  steps.unshift({ method: 'review', done: true });
  assert.equal(append({ result: 'OK', steps })().count, 0);
  completeMotion(motion, { motion: 'completed', action: 'A1.1' });
  assert.equal(refresh().count, 1);
  const join = { method: 'join', result: { action: 'A1.1' }, done: true };
  assert.equal(append({ result: 'OK', steps: [join] })().count, 1);
  assert.equal(rows.size, 4);
  assert.deepEqual([...rows][1].entries.map(({ step }) => step.method), ['launch', 'join']);
  assert.equal([...rows][3].entries.length, 10010);
});

test('An acknowledged launch stays pending and only overlaps concurrent work, including across cells', () => {
  const { rows, append } = timeline();
  const motion = { method: 'launch', motion: 'running' };
  const call = { steps: [motion], result: 'submitted' };
  recordActivity(call, { done: true, failed: false });
  const paint = append(call);
  assert.deepEqual(paint(), { count: 0, failed: 0, state: 'executing' });
  const [first] = rows;
  const next = {
    result: 'OK',
    steps: [
      { method: 'monitor', done: true, concurrent: true },
      { method: 'monitor', done: true, concurrent: true },
      { method: 'monitor', done: true },
    ],
  };
  assert.deepEqual(append(next)(), { count: 0, failed: 0, state: 'executing' });
  assert.equal(rows.size, 2);
  assert.equal(first.entries.length, 3);
  assert.equal(first.count, 2);
  completeMotion(motion, { action: 'A1.1', motion: 'rejected', result: { why: 'unreachable' } });
  assert.equal(motion.error, 'unreachable');
  assert.deepEqual(paint(), { count: 1, failed: 1, state: 'thinking' });
  assert.equal(first.failed, 1);
  assert.equal(first.count, 3);
  const history = timeline();
  history.append(call)();
  assert.deepEqual(history.append(next)(), paint());
  assert.equal(history.rows.size, 2);
});

test('Live preview frames are delivered once and shared with the completed cell only', async () => {
  const worker = { postMessage() {}, terminate() {} };
  const binding = { project: 'scene', id: 'test', backend: 'sim' };
  const live = {
    project: { id: 'scene' },
    status: () => ({ backend: 'sim', robots: [binding] }),
    prepareRua: () => worker,
  };
  const session = createHarness(live, new AbortController().signal, binding, {});
  const frames = [],
    sizes = [];
  const progress = Object.assign(() => {}, {
    frame: (image) => frames.push(image),
    reserve: (planned) => sizes.push(planned),
  });
  session.stream('observe()\n', progress);
  await worker.onmessage({ data: { planned: [[960, 240]] } });
  await worker.onmessage({ data: { planned: [[640, 240]] } });
  assert.deepEqual(sizes, [[[960, 240]], [[640, 240]]]);
  assert.equal(frames.length, 0);
  const frame = { data: new Uint8Array([1, 2]) };
  await worker.onmessage({ data: { frame } });
  assert.equal(frames[0], frame);
  const first = session.python({ code: 'observe()\n' }, progress);
  const result = { success: true, output: '' };
  await worker.onmessage({ data: { result } });
  assert.deepEqual((await first).framesForChat, [frame]);
  assert.equal(frames.length, 1);
  const second = session.python({ code: 'robot.look("left")' }, progress);
  await worker.onmessage({ data: { planned: [[320, 240]] } });
  await worker.onmessage({ data: { planned: [] } });
  await worker.onmessage({ data: { result: { success: false, output: 'offline' } } });
  assert.deepEqual(sizes.at(-1), []);
  assert.deepEqual((await second).framesForChat, []);
  session.close();
});

test('An isolated robot worker cannot continue after a backend change or cancellation', async (t) => {
  let worker,
    backend = 'sim',
    stopped = false;
  globalThis.Worker = class {
    constructor() {
      worker = this;
    }
    postMessage(data) {
      this.data = data;
    }
    terminate() {
      this.closed = true;
    }
  };
  t.after(() => {
    delete globalThis.Worker;
  });
  const binding = { project: 'scene', id: 'right', backend };
  const live = {
    project: { id: 'scene' },
    status: () => ({ backend, robots: [{ id: 'left' }, { id: 'right' }] }),
    prepareRua: () => new Worker(),
    execution: { owner: 'rua' },
    stop() {
      stopped = true;
    },
    rua: async () => ({ json: '{}' }),
  };
  const controller = new AbortController();
  const session = createHarness(live, controller.signal, binding, {});
  const pending = session.python({ code: 'robot.state()' });
  assert.deepEqual(worker.data, { code: 'robot.state()', ik: 'keyik', autoObserve: true, recording: true, team: true });
  backend = 'real';
  await worker.onmessage({ data: { payload: '{}' } });
  await assert.rejects(pending, /Robot changed/);
  assert(worker.closed && !stopped);
  backend = 'sim';
  const second = createHarness(live, controller.signal, binding, { capabilities: { ...ruaCapabilities(), ik: 'off' } });
  const running = second.python({ code: 'robot.state()' });
  assert.deepEqual(worker.data, { code: 'robot.state()', ik: 'off', autoObserve: true, recording: true, team: true });
  const message = worker.onmessage({ data: { payload: '{}' } });
  controller.abort();
  await message;
  await assert.rejects(running, { name: 'AbortError' });
  assert(worker.closed && stopped);
});

test('Native visual nodes have independent transforms, project cameras and optional body anchors', async () => {
  const file = 'test.json';
  const project = { files: new Map() };
  const spec = {
    nodes: [
      { type: 'group', id: 'base', body: 'prop' },
      { type: 'box', id: 'box', parent: 'base', size: [0.1, 0.2, 0.3] },
    ],
    cameras: [{ id: 'top', position: [0, 0, 1], target: [0, 0, 0] }],
  };
  project.files.set(file, JSON.stringify(spec));
  const layer = await visualLayer(project, file, [
    { id: 0, name: 'prop', position: [1, 2, 3], quaternion: [1, 0, 0, 0] },
  ]);
  assert.equal(layer.count, 2);
  assert(layer.cameras.has('top'));
  const box = layer.root.getObjectByName('box');
  layer.update([1, 2, 4, 1, 0, 0, 0]);
  assert.equal(box.parent.parent.position.z, 4);
  assert.equal(box.geometry.parameters.depth, 0.3);
  await assert.rejects(visualLayer(project, file, []), /Unknown body/);
  layer.dispose();
});

test('Workspace declarations and pinned CAD solver', async () => {
  const binary = await readFile('public/vision/cad-pose/lite_cad_pose.wasm');
  const { instance } = await WebAssembly.instantiate(binary);
  assert.equal(typeof instance.exports.refine, 'function');
  const { declarations } = await import('../../src/vision/catalog.js');
  for (const example of ['A01_basic', 'B10_tags', 'C01_tag_pick', 'blank']) {
    const { models } = JSON.parse(await readFile('src/scenes/' + example + '/playground.json'));
    assert(declarations(models).size);
  }
  for (const bad of [
    { source: '../hidden.obj' },
    { body: 'a', source: 'a.obj' },
    { body: 'a', scale: 0 },
    { source: 'a.py' },
    { body: 'a', quaternion: [0, 0, 0, 0] },
  ])
    assert.throws(() => declarations({ a: bad }));
});

test('Web reads omit credentials, preserve bytes, require a destination and honor provider protocols', async (t) => {
  const bytes = Uint8Array.of(255, 0, 4);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    return new Response(bytes, { headers: { 'content-type': 'image/jpeg' } });
  });
  const signal = new AbortController().signal;
  const url = 'https://example.org/image';
  await assert.rejects(fetchResource({ url }, signal), /project path/);
  await assert.rejects(fetchResource({ url: 'file:///test' }, signal), /HTTPS/);
  assert.deepEqual((await fetchResource({ url, path: 'test.jpg' }, signal)).data, bytes);
  assert.equal(searchAvailable({ protocol: 'chat' }), false);
  assert.equal(searchAvailable({ protocol: 'responses' }), true);
  assert.equal(
    searchAvailable({ protocol: 'google', metadata: { capabilities: { web_search: false } } }),
    false,
  );
});

test('GLB placement keeps the Y-to-Z conversion inside workspace rotation and translation', async () => {
  const json = JSON.stringify({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'tip', translation: [1, 2, 0] }],
  });
  const chunk = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4));
  const bytes = new Uint8Array(20 + chunk.length);
  new Uint32Array(bytes.buffer, 0, 5).set([0x46546c67, 2, bytes.length, chunk.length, 0x4e4f534a]);
  bytes.set(chunk, 20);
  const spec = {
    nodes: [
      { type: 'glb', file: 'part.glb', id: 'part', rotation: [0, 0, Math.PI / 2], position: [3, 4, 5] },
    ],
  };
  const files = new Map([
    ['layer.json', JSON.stringify(spec)],
    ['part.glb', bytes],
  ]);
  const layer = await visualLayer({ files }, 'layer.json', []);
  const tip = layer.root.getObjectByName('tip');
  const point = tip.getWorldPosition(tip.position.clone());
  const workspace = layer.root.worldToLocal(point);
  assert.deepEqual(
    workspace.toArray().map((x) => Math.round(x * 1e6) / 1e6),
    [3, 5, 7],
  );
  layer.dispose();
});

test('A project triangle mesh renders without a physics body and validates indices', async () => {
  const mesh = {
    vertices: [
      [0, 0, 0],
      [0, 1, 0],
      [1, 0, 0],
    ],
    triangles: [[0, 1, 2]],
  };
  const spec = { nodes: [{ type: 'mesh', id: 'part', file: 'part.json' }] };
  const files = new Map([
    ['exhibit.json', JSON.stringify(spec)],
    ['part.json', JSON.stringify(mesh)],
  ]);
  const layer = await visualLayer({ files }, 'exhibit.json', []);
  const part = layer.root.getObjectByName('part');
  assert.equal(part.geometry.getAttribute('position').count, mesh.vertices.length);
  assert.equal(part.geometry.index.count, mesh.triangles.length * 3);
  layer.dispose();
  mesh.triangles[0][0] = mesh.vertices.length;
  files.set('part.json', JSON.stringify(mesh));
  await assert.rejects(visualLayer({ files }, 'exhibit.json', []), /Invalid mesh/);
});

test('OBJ extraction joins all rigid parts in body coordinates and keeps earlier edits', async () => {
  const { Group, Mesh, BufferGeometry, Float32BufferAttribute } = await import('three');
  const { exportOBJ } = await import('../../src/workspace/export-obj.js');
  const { parseOBJ } = await import('../../src/workspace/obj.js');
  const body = new Group();
  body.userData.name = 'objects/part';
  body.position.set(12, 32, 54);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  const a = new Mesh(geometry),
    b = new Mesh(geometry.clone().setIndex([0, 1, 2]));
  a.position.z = 1;
  b.scale.x = -1;
  b.visible = false;
  body.add(a, b);
  const files = new Map(),
    ctx = {
      project: { files, write: (path, text) => files.set(path, text) },
      status: () => ({ backend: 'sim' }),
      getVisual: () => ({ bodies: [body] }),
    };
  const path = 'scene/models/part.obj';
  const input = { body: body.userData.name, path };
  const result = await exportOBJ(ctx, input);
  assert.equal(result.vertices, 6);
  assert.equal(result.triangles, 2);
  await assert.rejects(exportOBJ(ctx, input), /exists/);
  const mesh = parseOBJ(files.get(path));
  assert.deepEqual(mesh.triangles, [
    [0, 1, 2],
    [3, 5, 4],
  ]);
  assert.deepEqual(mesh.vertices[0], [0, 0, 1]);
  assert.deepEqual(mesh.vertices[4], [-1, 0, 0]);
  assert.throws(() => parseOBJ(files.get(path) + 'f 1 2 7'));
  assert.throws(() => parseOBJ('v 1 2 NaN\nf 1 1 1'));
  const node = { type: 'mesh', id: 'replacement', file: path, replace: true, body: body.userData.name };
  files.set('view.json', JSON.stringify({ nodes: [node] }));
  const layer = await visualLayer({ files }, 'view.json', [
    { name: node.body, id: 0, position: [0, 0, 0], quaternion: [1, 0, 0, 0] },
  ]);
  const model = {
    setBodyVisibility(names, visible) {
      assert.deepEqual(names, [node.body]);
      body.visible = visible;
    },
  };
  assert.equal(layer.root.getObjectByName(node.id).geometry.index.count, 6);
  layer.show(model, true);
  assert.equal(body.visible, false);
  layer.show(model, false);
  assert.equal(body.visible, true);
  layer.dispose();
});

test('STEP and IGES tessellate to the same ten millimetre cube in metres', async () => {
  const { default: init } = await import('occt-import-js');
  const { triangleOBJ, parseOBJ } = await import('../../src/workspace/obj.js');
  const reader = await init();
  for (const [ext, method] of [
    ['stp', 'ReadStepFile'],
    ['igs', 'ReadIgesFile'],
  ]) {
    const bytes = await readFile('node_modules/occt-import-js/test/testfiles/cube-10x10mm/Cube 10x10.' + ext);
    const result = reader[method](bytes, { linearUnit: 'millimeter' });
    assert.equal(result.success, true);
    const mesh = triangleOBJ(
      result.meshes.map((m) => ({ positions: m.attributes.position.array, indices: m.index.array })),
      0.001,
    );
    assert.equal(parseOBJ(mesh.text).vertices.length, 8);
    assert.equal(mesh.triangles, 12);
    assert.deepEqual(
      mesh.max.map((v, i) => v - mesh.min[i]),
      [0.01, 0.01, 0.01],
    );
  }
});

test('Opening a verified archive reuses triangles, editing its source invalidates them', async (t) => {
  const { geometrySource } = await import('../../src/workspace/geometry.js');
  const path = 'scene/models/part.stl',
    base = new Map([[path, 'original']]);
  let count = 0;
  globalThis.Worker = class {
    postMessage() {
      this.onmessage({ data: { triangles: ++count } });
    }
    terminate() {}
  };
  t.after(() => {
    delete globalThis.Worker;
  });
  const verified = await geometrySource({ files: base }, path);
  const project = { files: new Map(base), base };
  assert.equal(await geometrySource(project, path), verified);
  project.files.set(path, 'modified');
  assert.equal((await geometrySource(project, path)).triangles, 2);
  assert.equal((await geometrySource(project, path)).triangles, 2);
  project.files.set(path, 'edited again');
  assert.equal((await geometrySource(project, path)).triangles, 3);
});

test('REAL acquires a new write scope without sending an initial measured pose', async () => {
  const { createRemote } = await import('../../src/sim2real/worker.js');
  const calls = [];
  const joints = ['right_elbow_joint'];
  const device = createRemote(
    (type, data) => {
      calls.push(data.op ?? type);
      if (type === 'remote-request')
        queueMicrotask(() =>
          device.response({
            request: data.request,
            result: { lease: 'one', joints, hands: [], state: device.status() },
          }),
        );
    },
    { joints },
    { joints },
  );
  device.receive({ t: 1, joints: [[0.9, 0, 0]] });
  await device.start(null, {}, true, null);
  device.write([[20], [1], [1], [0], [0]]);
  await assert.rejects(device.start(null, {}, true, null));
  device.stop();
  await device.start(null, {}, true, null);
  device.write([[20], [1], [0.8], [0], [0]]);
  device.stop();
  device.stop();
  assert.deepEqual(calls, [
    'acquire',
    'remote-command',
    'remote-release',
    'acquire',
    'remote-command',
    'remote-release',
  ]);
});

test('REAL head and left gripper tasks work without right hand or torque feedback', async () => {
  const { createRemote } = await import('../../src/sim2real/worker.js');
  const joints = ['head_pitch_joint'],
    calls = [];
  const device = createRemote(
    (type, data) => {
      if (type === 'remote-release') calls.push('release');
      if (type !== 'remote-request') return;
      calls.push(data.op);
      const result = {
        lease: data.request,
        joints: data.args.joints,
        hands: [],
        state: {
          t: data.request + 1,
          joints: [[0.1]],
          grippers: { left: data.args.grippers ? [0.3] : null },
        },
      };
      queueMicrotask(() => device.response({ request: data.request, result }));
    },
    { joints, grippers: ['left'] },
    { joints },
  );
  device.receive({ t: 1, joints: [[0.1]], grippers: { left: null }, hands: { right: [[], [], ''] } });
  await device.start(null, {}, true, joints);
  assert.ok(Number.isNaN(device.deviceState(0, 'gripper')[0][0]));
  device.stop();
  await device.start('gripper', {}, false, null);
  assert.equal(device.deviceState(0, 'gripper')[0][0], 0.3);
  assert.ok(Number.isNaN(device.deviceState(0, 'gripper')[1][0]));
  device.stop();
  await device.start(null, {}, true, joints);
  assert.deepEqual(calls, ['acquire-joints', 'release', 'acquire-hand', 'release', 'acquire-joints']);
  assert.deepEqual(device.deviceState(1, 'wuji_hand2'), [undefined, undefined]);
  assert.match(device.handFeedback(1)[2], /right/);
  device.stop();
});

test('switching REAL arms only writes the selected arm and ignores unrelated missing positions', async () => {
  const { createRemote } = await import('../../src/sim2real/worker.js');
  const joints = ['left_elbow_joint', 'right_elbow_joint'];
  const frames = [],
    requests = [];
  const device = createRemote(
    (type, data) => {
      if (type === 'remote-command') frames.push(structuredClone(data.value));
      if (type !== 'remote-request') return;
      requests.push(data.op);
      const result = { lease: data.request, joints: data.args.joints, hands: [], state: device.status() };
      queueMicrotask(() => device.response({ request: data.request, result }));
    },
    { joints },
    { joints },
  );
  device.receive({
    t: 1,
    joints: [
      [0.2, 0, 0],
      [0.3, 0, 0],
    ],
  });
  await device.start(null, {}, true, [joints[1]]);
  device.write([
    [10, 20],
    [1, 2],
    [NaN, 0.8],
    [0, 0],
    [0.1, 0.2],
  ]);
  device.stop();
  await device.start(null, {}, true, [joints[0]]);
  device.write([
    [10, 20],
    [1, 2],
    [0.6, NaN],
    [0, 0],
    [0.1, 0.2],
  ]);
  device.stop();
  assert.deepEqual(requests, ['acquire-joints', 'acquire-joints']);
  assert.deepEqual(
    frames.map((frame) => frame.rows),
    [[[20, 2, 0.8, 0, 0.2]], [[10, 1, 0.6, 0, 0.1]]],
  );
  assert.notEqual(frames[0].lease, frames[1].lease);
});

test('All built-in model handles reference a local geometric source in their environment', async () => {
  const { readdir } = await import('node:fs/promises');
  const { declarations } = await import('../../src/vision/catalog.js');
  for (const scene of await readdir('src/scenes')) {
    if (!/^[ABC]\d/.test(scene)) continue;
    const config = JSON.parse(await readFile('src/scenes/' + scene + '/playground.json'));
    if (!config.models) continue;
    const [owner, ...parts] = config.model.split('/');
    const path = ['src/scenes', owner, 'runtime', ...parts, 'scene.gltf'].join('/');
    const { nodes } = JSON.parse(await readFile(path));
    for (const [id, spec] of declarations(config.models)) {
      if (!spec.body) continue;
      const root = nodes.find((n) => n.extras?.name === spec.body);
      assert(
        root?.children?.some((i) => nodes[i].mesh != null),
        scene + '/' + id,
      );
    }
  }
});

test('Clean detached scan fragments, convert millimetres and axes, rasterize the local silhouette', async () => {
  const { declarations } = await import('../../src/vision/catalog.js');
  const { checkMesh, localMesh, silhouette } = await import('../../src/vision/mesh.js');
  const text =
    'v 0 0 0\nv 100 0 0\nv 100 200 0\nv 0 200 0\nf 1 2 3\nf 1 3 4\n' + 'v 1 2 3\nv 4 5 6\nv 5 6 8\nf 5 6 7\n';
  const spec = declarations({
    scan: {
      source: 'single.obj',
      scale: 0.001,
      origin: [0.05, 0.1, 0],
      quaternion: [1, 0, 0, 1],
      largest: true,
    },
  }).get('scan');
  const mesh = await localMesh(text, spec);
  checkMesh(mesh);
  assert.equal(mesh.triangles.length, 6);
  assert.deepEqual(
    mesh.size.map((x) => Math.round(x * 1000)),
    [200, 100, 0],
  );
  const image = silhouette(mesh, 100, 100, [100, 50, 50, 0, 0, 1, 1, 0, 0, 0]);
  assert(image[5050] && !image[0]);
  assert(image.reduce((a, b) => a + b) >= 200);
});

test('Visual subtrees retain scale and child transforms without parent placement', async () => {
  const { localOBJ } = await import('../../src/workspace/export-obj.js');
  const view = {
    nodes: [
      { id: 'root', type: 'group', position: [14, 25, 36], scale: [2, 1, 1] },
      { id: 'piece', parent: 'root', type: 'box', position: [1, 0, 0], size: [2, 2, 2] },
    ],
  };
  const layer = await visualLayer({ files: new Map([['view.json', JSON.stringify(view)]]) }, 'view.json', []);
  const result = localOBJ(layer.nodes.get('root'), true);
  assert.deepEqual(result.min, [0, -1, -1]);
  assert.deepEqual(result.max, [4, 1, 1]);
  layer.dispose();
});

test('REAL uses one latest frame and the available joint state unless a sequence is requested', async () => {
  const { createRemote } = await import('../../src/sim2real/worker.js');
  const joints = ['axis'],
    requests = [];
  const device = createRemote(
    (type, data) => {
      requests.push(data.args);
      queueMicrotask(() => device.response({ request: data.request, result: { sequence: requests.length } }));
    },
    { joints },
    { joints, groups: { waist: [0], head: [] } },
  );
  device.receive({ t: 1, joints: [[0, 0, 0]] });
  const frame = await device.observation('observation.images.global');
  assert.equal(frame.sequence, 1);
  assert.deepEqual(frame.q, [0]);
  await device.camera('observation.images.global', frame.sequence, 1);
  assert.deepEqual(requests, [
    { name: 'observation.images.global', preview: true },
    { name: 'observation.images.global', after: 1, timeout: 1 },
  ]);
});

test('A fixed SIM head cannot supply a REAL extrinsic without both measured head joints', async () => {
  const { createRemote } = await import('../../src/sim2real/worker.js');
  const key = 'observation.images.global',
    joints = ['waist_yaw_joint'];
  let sequence = 0;
  const device = createRemote(
    (_, data) =>
      queueMicrotask(() => {
        device.receive({ t: ++sequence, joints: [[0, 0, 0]] });
        device.response({ request: data.request, result: { sequence } });
      }),
    { joints },
    { joints: [...joints, 'head_yaw_joint', 'head_pitch_joint'], groups: { waist: [0], head: [1, 2] } },
  );
  assert.equal((await device.observation(key)).sync, 'missing-state');
});

test('REAL wrist extrinsics use only the waist and the corresponding arm', async () => {
  const { createRemote } = await import('../../src/sim2real/worker.js');
  const joints = ['waist_yaw_joint', 'left_shoulder', 'right_shoulder'];
  const device = createRemote(
    (_, data) => queueMicrotask(() => device.response({ request: data.request, result: { sequence: 1 } })),
    { joints },
    { joints, groups: { waist: [0], left_arm: [1], right_arm: [2] } },
  );
  device.receive({ t: 1, joints: [[0], [1]] });
  assert.deepEqual((await device.observation('observation.images.left_wrist')).q, [0, 1, undefined]);
  assert.equal((await device.observation('observation.images.right_wrist')).sync, 'missing-state');
});

test('caught self-collisions prompt a single recovery hint for the enabled controller', async () => {
  const binding = { project: 'scene', id: 'Cyan', backend: 'sim' };
  for (const ik of ['off', 'keyik']) {
    const worker = { postMessage() {}, terminate() {} };
    const live = {
      project: { id: 'scene' },
      status: () => ({ backend: 'sim', robots: [binding] }),
      prepareRua: () => worker,
    };
    const session = createHarness(live, new AbortController().signal, binding, { capabilities: { ...ruaCapabilities(), ik } });
    assert.equal(JSON.parse(session.card).ik, ik);
    const pending = session.python({ code: 'attempt()' });
    const failure = (error) => worker.onmessage({ data: { activity: { done: true, failed: true, error } } });
    await failure('Self-collision: arm / waist');
    assert(!session.reminders());
    await failure('Action rejected before motion: Self-collision: arm / waist');
    await worker.onmessage({ data: { result: { success: true, output: '' } } });
    await pending;
    const hint = session.reminders();
    assert.match(hint, ik !== 'off' ? /robot\.goto/ : /robot\.write/);
    assert.match(hint, /dry_run=True/);
    assert(!session.reminders());
    session.close();
  }
});

test('RUA card includes authorized model IDs without exposing scene bindings', () => {
  const binding = { project: 'scene', id: 'Cyan', backend: 'sim' };
  const models = { cup: { body: 'objects/cup' }, book: { body: 'objects/book', description: 'Blue' } };
  const live = {
    project: { id: 'scene' },
    status: () => ({ backend: 'sim', robots: [binding], config: { models } }),
    prepareRua: () => ({ terminate() {} }),
  };
  const session = createHarness(live, new AbortController().signal, binding, {});
  assert.deepEqual(JSON.parse(session.card).models, { cup: '', book: 'Blue' });
  session.close();
});
