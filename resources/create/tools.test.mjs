import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { z } from 'zod/mini';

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
  async function mount(options = {}, folder = project.id, selected = [], media, local = false) {
    mountAgent(
      { ...runtime, ...options },
      editor,
      () => {},
      () => session,
    );
    const kit = await createTools(
      (name, description, params, run) => [name, { run, schema: z.object(params) }],
      new AbortController().signal,
      { config: { protocol: 'responses' }, folder, selected, media, local },
    );
    async function call(name, args = {}) {
      const { run, schema } = (await kit.current())[name];
      return run(schema.parse(args));
    }
    return { ...kit, call };
  }
  return { state, project, mount, skillText, server };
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
      !available.rua_session &&
      !available.run.schema.shape.cell,
  );
  const bound = await mount({}, 'Other');
  await assert.rejects(bound.call('run', { code: 'print(1)' }), /differs/);
  await assert.rejects(bound.call('run', { code: 'print(1)', runtime: 'Test' }), /read-only/);
  state.robots = [];
  const rua = await call('read_file', { path: '/skills/rua/SKILL.md' });
  assert.match(rua.text, /RUA\(instance=robot_id\)/);
  assert.doesNotMatch(rua.text, /robot\.(gripper|hands)\(/);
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

test('run uses the same JavaScript session in SIM and REAL while scene_command stays in SIM', async (t) => {
  const { mount, state, project, server } = await workspace(t);
  const { sceneCommand } = await server.ssrLoadModule('/src/scenes/C02_desk_tidy/scripts/index.js');
  state.simulation = { deskSeed: 42 };
  const { call, current } = await mount({
    sceneCommand,
    runJavaScript: async (code) => ({ code }),
    lab(input) {
      assert.equal(input.action, 'scene_command');
      assert.deepEqual(input.message, { type: 'desk-layout', seed: 43, reference: false });
      state.simulation = { deskSeed: input.message.seed };
    },
  });
  const sim = await current();
  const code = 'return model.nq';
  const js = { language: 'javascript', code };
  assert.deepEqual(await call('run', js), { code });
  await call('write_file', { path: 'probe.js', source: code });
  assert.deepEqual(await call('run', { language: 'javascript', path: 'probe.js' }), { code });
  assert.equal(project.files.get('probe.js'), code);
  for (const extra of [{ fast: true }, { background: true }, { cell: 'one' }, { path: 'probe.js' }])
    await assert.rejects(call('run', { ...js, ...extra }));
  assert.deepEqual(await call('scene_command', { action: 'next-seed' }), { deskSeed: 43 });
  state.busy = true;
  await assert.rejects(call('run', js), /busy/);
  await assert.rejects(call('scene_command', { action: 'reference' }), /busy/);
  state.busy = false;
  state.backend = 'real';
  assert.ok(!(await current()).scene_command);
  await assert.rejects(sim.scene_command.run({ action: 'reference' }), /unavailable/);
  assert.deepEqual(await call('run', js), { code });
  assert.deepEqual(await call('run', { path: 'probe.js' }), { code });
  assert.deepEqual(await call('run', { code: 'print(1)' }), { code: 'print(1)' });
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
  await assert.rejects(call('write_file', { path: from, from: 'raw.bin' }), /Read-only project/);
  const bridge = await mount({}, project.id, [], undefined, true);
  await bridge.call('write_file', { path: from, from: 'raw.bin' });
  await bridge.call('write_file', { path: 'clone.bin', from });
  assert.deepEqual(project.files.get('clone.bin'), bytes);
  const js = await call('read_file', { path: '/docs/javascript.md' });
  assert.match(js.text, /mj_versionString/);
  const [hit] = await call('read_file', { path: '/sdk/index.jsonl', query: 'Arm.move(' });
  const row = JSON.parse(hit.text);
  const file = await call('read_file', { path: row.path, length: 30000 });
  assert.match(file.text.split('\n')[row.line - 1], /def move/);
  assert.match((await call('read_file', { path: '/docs/sdk.md' })).text, /\]\(\/sdk\/metalbrew_sdk/);
});

test('RUA uses the current language and shares instructions and CAD metadata across backends', async (t) => {
  const { state, project, skillText, server } = await workspace(t);
  const { episode } = await server.ssrLoadModule('/src/create/rua/harness.js');
  const { switchLanguage } = await server.ssrLoadModule('/src/locales/index.js');
  const runtime = {
    project,
    status: () => state,
    cameraNodes: { onboard: () => ['head'], access: () => [], visible: () => [] },
    ruaSensor() {},
    prepareRua: () => ({ terminate() {} }),
  };
  state.config = {
    models: { plain: { body: 'objects/part' }, marked: { source: 'a.obj', description: 'Blue' } },
  };
  function prompt(backend, capabilities = {}) {
    state.config.ruaCapabilities = { Cyan: capabilities };
    state.backend = backend;
    const binding = { ...state.robots[0], project: project.id, backend };
    const skill = skillText('rua', runtime, binding, capabilities);
    const { instructions, card, reminders, close, initialCode } = episode(
      runtime,
      new AbortController().signal,
      (name) => [name, {}],
      null,
      skill,
      binding,
      {},
    );
    const restored = reminders(true);
    close();
    assert.deepEqual(JSON.parse(card).models, capabilities.cad === false ? undefined : { plain: '', marked: 'Blue' });
    assert.equal(initialCode, capabilities.autoObserve === false ? null : backend === 'real' ? 'observe(None)' : 'observe()');
    return { instructions, card, restored };
  }
  const manual = prompt('sim', { ik: 'off', cad: false, gripDetection: false, autoObserve: false, team: false });
  assert.match(manual.instructions, /自动观测已关闭/);
  assert.doesNotMatch(manual.instructions, /KeyIK|robot\.(models|estimate|goto|arc|watch_grip)\(|team\.wake/);
  assert.match(manual.instructions, /robot\.write_chain\(/);
  assert.match(manual.instructions, /robot\.gripper/);
  assert.match(manual.instructions, /robot\.review\(/);
  assert.doesNotMatch(manual.instructions, /robot\.record\(/);
  const zh = prompt('sim');
  assert.equal(JSON.parse(zh.card).ik, 'keyik');
  assert.match(zh.instructions, /KeyIK.*robot\.goto/);
  assert.match(zh.instructions, /robot\.keyframes.*直接调整关节角/);
  assert.match(zh.instructions, /预备姿态.*robot\.state\(\).*精修末端/);
  assert.match(zh.instructions, /中文/);
  assert.match(zh.instructions, /打滑.*多次尝试.*重试前.*robot\.review\(action=-1\)/);
  assert.match(zh.instructions, /robot\.recording\(/);
  assert.ok('recording' in JSON.parse(zh.card));
  const off = prompt('sim', { recording: false });
  assert.doesNotMatch(off.instructions, /robot\.(recording|review)\(|滚动录制|回看/);
  assert.ok(!('recording' in JSON.parse(off.card)));
  assert.deepEqual(prompt('real'), zh);
  globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4 };
  t.after(() => delete globalThis.NodeFilter);
  document.createTreeWalker = () => ({ nextNode: () => null });
  document.title = '';
  localStorage.setItem = () => {};
  switchLanguage();
  const en = prompt('real');
  assert.match(en.instructions, /English/);
  assert.doesNotMatch(en.instructions, /中文/);
  assert.deepEqual(prompt('sim'), en);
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
  const global = skillText('rua', runtime);
  assert.match(global, /robot\.hand_pose\(/);
  assert.match(global, /robot\.gripper\(/);
  assert.doesNotMatch(global, /robot\.(review|launch|watch_hand|watch_grip)\(|team\./);
  assert.doesNotMatch(skillText('rua', runtime, state.robots[1], { recording: false }), /robot.review/);
});

test('D01 reads categories from the workspace and only exposes motion publishing in SIM', async (t) => {
  const { project, server, mount, state } = await workspace(t);
  const { creativeStudios, catalog, routeScene, setSceneRoute, firstScene } =
    await server.ssrLoadModule('/src/scenes/index.js');
  const params = new URLSearchParams('scene=' + firstScene);
  assert.equal(
    catalog.some((group) => group.items.some((item) => item.studio)),
    false,
  );
  assert.deepEqual(
    creativeStudios.items.map((item) => item.lab),
    ['motion', 'video', 'roleplay'],
  );
  for (const item of creativeStudios.items) {
    setSceneRoute(params, item.id);
    assert.equal(params.toString(), 'studio=' + item.lab);
    assert.equal(routeScene(params), item.id);
    assert.equal(routeScene(new URLSearchParams('scene=' + item.id)), undefined);
  }
  setSceneRoute(params, firstScene);
  assert.equal(params.toString(), 'scene=' + firstScene);
  assert.equal(routeScene(params), firstScene);
  const base = '/src/scenes/D01_motion_generation/';
  const { libraryBase, categories, inbox } = await server.ssrLoadModule(base + 'studio/library.js');
  const { syncMotions, motionPath } = await server.ssrLoadModule(base + 'studio/workspace.js');
  const { studioState } = await server.ssrLoadModule(base + 'studio/store.js');
  const { examples } = await server.ssrLoadModule(base + 'index.js');
  project.apply(libraryBase());
  const groups = categories(project.files);
  assert.deepEqual(
    groups.filter((c) => c.expanded).map((c) => c.dir),
    ['actions/inbox', 'actions/recommended'],
  );
  assert.deepEqual(groups.flatMap((c) => [...c.ids]).sort(), examples.map((e) => e.id).sort());
  const presets = examples.map((example) => ({ id: example.id, example, metadata: {} }));
  syncMotions(project, presets, true);
  const id = 'demo-vanishing-coin';
  const find = () => studioState.actions.find((item) => item.id === id);
  assert.equal(motionPath(find()), 'actions/recommended/' + id + '/motion.json');
  project.move('actions/recommended/' + id, 'actions/custom/' + id);
  project.move('actions/inbox', 'actions/mine');
  assert.equal(inbox(syncMotions(project, presets)), 'actions/mine');
  assert.equal(motionPath(find()), 'actions/custom/' + id + '/motion.json');
  project.move('actions/custom');
  syncMotions(project, presets);
  assert.equal(find(), undefined);
  const { current } = await mount({ entry: {}, motion: { publication() {} } }, project.id, ['workshop']);
  const schema = (await current()).workshop.schema;
  assert.equal(schema.safeParse({ action: 'check', id: 'mine' }).success, true);
  assert.equal(schema.safeParse({ action: 'publish' }).success, false);
  assert.equal(schema.safeParse({ action: 'create', id: 'mine' }).success, false);
  state.backend = 'real';
  assert.equal((await current()).workshop, undefined);
});
