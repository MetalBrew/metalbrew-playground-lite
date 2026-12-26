import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { z } from 'zod';

async function workspace(t) {
  const globals = {
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      compatMode: 'CSS1Compat',
      documentElement: { dataset: {}, style: {} },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    localStorage: { getItem: () => null },
    window: new EventTarget(),
    location: new URL('http://localhost'),
  };
  Object.assign(globalThis, globals);
  const server = await createServer({
    configFile: false,
    plugins: [
      {
        name: 'test-resources',
        resolveId(id) {
          if (id === 'virtual:scene-resources') return id;
        },
        load(id) {
          if (id === 'virtual:scene-resources') return 'export default {};export const scenes={}';
        },
      },
    ],
    ssr: { noExternal: ['@icon-park/svg'] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(async () => {
    await server.close();
    for (const name in globals) delete globalThis[name];
  });
  const { createTools, skillText } = await server.ssrLoadModule('/src/create/tools.js');
  const { mountAgent } = await server.ssrLoadModule('/src/create/host.js');
  const { openWorkspace } = await server.ssrLoadModule('/src/workspace/store.js');
  const state = { backend: 'sim', robots: [{ id: 'Cyan', tools: { left: 'gripper' } }], ready: true };
  const project = openWorkspace('Test', new Map());
  const runtime = {
    project,
    detail: { before() {} },
    entry: { workspace: true },
    execution: { log: [] },
    status: () => state,
    stage: { captureCamera() {} },
    lab: () => ({ trajectory: [] }),
    cameraNodes: { agent: () => state.backend },
    resetScene() {},
    setLayer() {},
    stop() {},
    selectRobot() {},
    changeEffector() {},
    runCode: async (code) => ({ code }),
    runAll: () => project.book,
    runCell: (id) => id,
  };
  const editor = { context: () => ({}), run() {} };
  const session = { node: {}, refresh() {}, newChat() {}, ruaSession() {} };
  async function mount(options = {}, folder = project.id, selected = [], media) {
    mountAgent(
      { ...runtime, ...options },
      editor,
      () => {},
      () => session,
    );
    const kit = await createTools(
      (name, description, params, run) => [name, { run, schema: z.object(params) }],
      new AbortController().signal,
      { config: { protocol: 'responses' }, folder, selected, media },
    );
    async function call(name, args = {}) {
      const { run, schema } = (await kit.current())[name];
      return run(schema.parse(args));
    }
    return { ...kit, call };
  }
  return { state, project, mount, skillText };
}

test('write_file copies selected original media into the workspace without changing the session', async (t) => {
  const { mount, project } = await workspace(t);
  const media = new Map([
    ['/media/first.webm', new Uint8Array([0, 1, 2, 3])],
    ['/media/second.png', new Uint8Array([0, 4, 5, 6])],
  ]);
  const { call } = await mount({}, project.id, [], media);
  for (const [from, data] of media) {
    const path = 'assets/' + from.split('/').pop();
    await call('write_file', { from, path });
    assert.deepEqual(project.files.get(path), data);
    assert.deepEqual(media.get(from), data);
  }
  await assert.rejects(call('write_file', { from: '/media/missing.webm', path: 'assets/unknown.webm' }));
  assert.ok(!project.files.has('assets/unknown.webm'));
});

test('Workspace tools are discoverable, runtime scoped and independent of notebook support', async (t) => {
  const { mount, state, project } = await workspace(t);
  const { call, current, snapshot } = await mount();
  const core = await current();
  assert.deepEqual(Object.keys(core).sort(), [
    'ask_user',
    'inspect_environment',
    'patch_file',
    'read_file',
    'rua_session',
    'run',
    'shell',
    'show_run_card',
    'write_file',
  ]);
  assert.equal(await current(), core);
  assert.ok(snapshot().groups.web.includes('web_search'));
  await assert.rejects(call('inspect_environment', { activate: ['unknown'] }), /Unavailable/);
  assert.equal(await current(), core);
  await call('read_file', { path: '/skills/experiments/SKILL.md' });
  const sim = await current();
  assert.ok(sim.scene && sim.observe && sim.simulation && sim.replay);
  await call('inspect_environment', { activate: ['devices', 'cameras', 'workshop', 'files'] });
  assert.ok((await current()).archive);
  state.backend = 'real';
  await assert.rejects(sim.simulation.run({ action: 'inspect' }), /unavailable/);
  const real = await current();
  for (const key of ['simulation', 'replay', 'scene', 'observe', 'workshop', 'open_scene'])
    assert.ok(!(key in real));
  assert.ok(!real.playground.schema.shape.effector && !real.run.schema.shape.fast);
  assert.equal(await call('camera_node', { action: 'list' }), 'real');
  state.backend = 'sim';
  assert.ok((await current()).workshop);
  const plain = await mount({ runCell: undefined, runAll: undefined }, project.id, ['vision']);
  const available = await plain.current();
  assert.ok(
    available.simulation &&
      available.camera_node &&
      available.rua_session &&
      !available.run.schema.shape.cell,
  );
  const bound = await mount({}, 'Other');
  await assert.rejects(bound.call('run', { code: 'print(1)' }), /differs/);
  assert.deepEqual(await bound.call('run', { code: 'print(1)', runtime: 'Test' }), { code: 'print(1)' });
  state.robots = [];
  assert.ok(!(await bound.current()).rua_session);
  const video = await mount({
    motion: { video: true },
    lab: null,
    entry: null,
    library: true,
    runCell: null,
    runAll: null,
  });
  const d03 = await video.current();
  assert.ok(d03.list_motions && d03.show_motion && d03.inspect_video && !d03.show_run_card);
  assert.deepEqual(video.snapshot().groups.simulation, ['observe']);
  const d01 = await (
    await mount({ motion: { video: false }, lab: null, entry: null, library: true })
  ).current();
  for (const name of [
    'list_motions',
    'show_motion',
    'deliver_motion',
    'measure_pose',
    'compose_music',
    'synthesize_speech',
    'analyze_video',
  ])
    assert.ok(d01[name], name);
});

test('Unified file and execution surface preserves cell identity, atomic edits, copies, jobs and SDK lookup', async (t) => {
  const { mount, project } = await workspace(t);
  const { call, current } = await mount();
  const path = 'demo.ipynb';
  const source = JSON.stringify({
    metadata: { title: 'keep' },
    cells: [{ id: 'a', cell_type: 'code', source: ['print(1)'], outputs: [{ text: 'keep' }] }],
  });
  await call('write_file', { path, source });
  const read = async (raw) => (await call('read_file', { path, raw })).text;
  assert.doesNotMatch(await read(), /keep/);
  assert.equal(await read(true), source);
  await assert.rejects(
    call('patch_file', {
      path,
      cells: [
        { action: 'delete', id: 'a' },
        { action: 'move', id: 'a', index: 0 },
      ],
    }),
    /Missing cell/,
  );
  assert.equal(await read(true), source);
  const { ids } = await call('patch_file', {
    path,
    cells: [
      { action: 'insert', type: 'markdown', source: 'intro' },
      { action: 'edit', id: 'a', source: 'print(2)' },
      { action: 'move', id: 'a', index: 1 },
    ],
  });
  const doc = JSON.parse(await read(true));
  assert.equal(doc.metadata.title, 'keep');
  assert.equal(doc.cells[1].outputs[0].text, 'keep');
  assert.equal(doc.cells[0].id, ids[0]);
  assert.equal(await call('run', { path, cell: 'a' }), 'a');
  assert.equal(await call('run', { path }), path);
  await assert.rejects(call('run', { path, cell: ids[0] }), /Unknown code cell/);
  await assert.rejects(call('run', { path, code: 'pass' }), /exactly one/);
  assert.equal((await call('show_run_card', { path })).card.path, path);
  project.write(path, source);
  await assert.rejects(call('patch_file', { path, cells: [{ action: 'delete', id: 'a' }] }), /Read latest/);
  await call('write_file', { path: 'main.py', source: 'print(42)' });
  const { id } = await call('run', { path: 'main.py', background: true });
  assert.ok((await current()).job);
  assert.equal((await call('job', { action: 'wait', id })).code, 'print(42)');
  const bytes = new Uint8Array([0, 255, 3]);
  project.write('raw.bin', bytes);
  const from = '/workspace/Other/out.bin';
  await call('write_file', { path: from, from: 'raw.bin' });
  await call('write_file', { path: 'clone.bin', from });
  assert.deepEqual(project.files.get('clone.bin'), bytes);
  const [hit] = await call('read_file', { path: '/sdk/index.jsonl', query: 'Arm.move(' });
  const row = JSON.parse(hit.text);
  const file = await call('read_file', { path: row.path, length: 30000 });
  assert.match(file.text.split('\n')[row.line - 1], /def move/);
  assert.match((await call('read_file', { path: '/docs/sdk.md' })).text, /\]\(\/sdk\/metalbrew_sdk/);
});

test('RUA guidance follows the bound tools, including mixed and bare wrists', async (t) => {
  const { state, skillText } = await workspace(t);
  const runtime = { status: () => state };
  const hand = 'wuji_hand2';
  const grip = 'gripper';
  state.robots = [
    [hand, hand],
    [grip, grip],
    [null, hand],
    [hand, grip],
    [null, null],
  ].map(([left, right], id) => ({
    id,
    tools: { left, right },
  }));
  for (const robot of state.robots) {
    const guide = skillText('rua', runtime, robot);
    for (const [tool, names] of [
      [hand, ['hand_pose', 'hand_geometry', 'hands', 'watch_hand']],
      [grip, ['gripper', 'watch_grip']],
    ])
      for (const name of names)
        assert.equal(guide.includes('robot.' + name + '('), Object.values(robot.tools).includes(tool), name);
  }
  const notebook = skillText('rua', runtime);
  assert.match(notebook, /robot.hand_pose/);
  assert.match(notebook, /robot.gripper/);
  assert.doesNotMatch(notebook, /watch_hand|watch_grip|robot.launch/);
});
