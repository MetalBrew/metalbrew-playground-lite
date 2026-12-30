import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { z } from 'zod/mini';
import * as customIcons from '../../src/ui/custom-icons.js';
import { archiveWorkspace } from '../../src/workspace/store.js';
import { decodeIdle, idlePreview } from '../../src/simulation/idle.js';
import { createRobot, servoPower } from '../../src/simulation/robot.js';
import { randomUUID } from '../../src/authoring/uuid.js';

const scenes = new URL('../../src/scenes/', import.meta.url);
const read = (path) => readFileSync(new URL(path, scenes), 'utf8');
const ids = readdirSync(scenes).filter(
  (id) => /^[ABC]\d\d_/.test(id) && existsSync(new URL(id + '/playground.json', scenes)),
);

test('workspace modules can allocate IDs on HTTP origins without crypto.randomUUID', (t) => {
  t.mock.method(crypto, 'randomUUID', () => assert.fail('secure-context API'));
  assert.match(randomUUID(), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.doesNotMatch(read('../workspace/modules.js'), /crypto\.randomUUID/);
});

const idle = decodeIdle(readFileSync(new URL('../simulation/idle.npz', scenes)));

test('SIM stays in RUN between clients and returns to idle only on application exit', () => {
  const data = { time: 0, qpos: [0, 0], qvel: [0, 0], ctrl: [] };
  const meta = {
    joints: ['right_shoulder_pitch_joint', 'right_shoulder_roll_joint'],
    qadr: [0, 1],
    dofs: [0, 1],
    home: [-0.56, -0.33],
    hand_q: [],
    dt: 0.002,
  };
  const robot = createRobot(meta, data);
  robot.initialize(idle);
  const first = data.qpos.slice();
  assert.equal(robot.state, 'IDLE');
  assert.equal(robot.task, null);
  assert.ok(robot.acquire('playground'));
  assert.equal(robot.status().phase, 'enter_app');
  assert.equal(robot.acquire('teleop'), false);
  data.time = 1.25;
  assert.equal(robot.update().position[0], first[0] + 0.15625 * (meta.home[0] - first[0]));
  data.time = 2.5;
  const midpoint = robot.update().position.slice();
  assert.ok(Math.abs(midpoint[1] - (first[1] + meta.home[1]) / 2) < 1e-12);
  data.qpos = meta.home.slice();
  data.time = 5;
  robot.update();
  assert.equal(robot.state, 'RUN');
  assert.equal(robot.status(0.01).hz, 100);
  assert.ok(robot.acquire('playground'));
  data.time = 71;
  assert.equal(robot.update(), null);
  assert.equal(robot.status().elapsed, 66);
  robot.release('teleop');
  assert.equal(robot.task, 'playground');
  robot.release('playground');
  assert.equal(robot.state, 'RUN');
  assert.equal(robot.status().application, 'playground');
  robot.exit();
  assert.equal(robot.task, null);
  assert.equal(robot.state, 'IDLE');
  assert.deepEqual([...robot.update().position], meta.home);
  data.time += 5;
  assert.deepEqual([...robot.update().position], first);
  assert.equal(robot.acquire(''), false);
  assert.ok(robot.acquire('teleop'));
  assert.equal(robot.state, 'BUSY');
  assert.equal(robot.task, 'teleop');
  robot.release('teleop');
  assert.equal(robot.task, null);
  robot.fault('Invalid torque');
  assert.equal(robot.state, 'FAULT');
  assert.equal(robot.status().error, 'Invalid torque');
  assert.equal(robot.acquire('playground'), false);
});

test('both arms follow OS interpolation from the measured pose, including an interrupted start', () => {
  const joints = idle.joints,
    qadr = joints.map((_, i) => i);
  const home = joints.map((name, i) => (name.endsWith('elbow_joint') ? 1.45 : i % 2 ? -0.56 : 0.33));
  const data = { time: 0, qpos: [], qvel: qadr.map((i) => 0.01 * (i - 7)), ctrl: [] };
  const robot = createRobot({ joints, home, qadr, dofs: qadr, dt: 0.002 }, data);
  robot.initialize(idle);
  robot.acquire('teleop');
  function check(at) {
    data.time = at;
    const { position, velocity } = robot.update();
    const t = at / 5,
      u = 1 - t;
    for (const i of qadr) {
      const delta = home[i] - data.qpos[i],
        v0 = data.qvel[i];
      const q = data.qpos[i] + delta * t * t * (3 - 2 * t) + 5 * t * u * u * v0;
      const v = (delta * 6 * t * u) / 5 + v0 * u * (1 - 3 * t);
      assert.ok(Math.abs(position[i] - q) < 1e-12);
      assert.ok(Math.abs(velocity[i] - v) < 1e-12);
    }
    return { qpos: Array.from(position), qvel: Array.from(velocity) };
  }
  check(0);
  Object.assign(data, check(2));
  robot.release('teleop');
  assert.deepEqual([...robot.hold], data.qpos);
  assert.equal(robot.task, null);
  assert.equal(robot.state, 'IDLE');
  assert.deepEqual([...robot.update().position], data.qpos);
  assert.ok(robot.acquire('rua'));
  assert.equal(robot.state, 'RUN');
  assert.deepEqual([...robot.hold], data.qpos);
  data.time += 5;
  assert.equal(robot.update(), null);
  assert.equal(robot.state, 'RUN');
  assert.equal(robot.status().task, 'rua');
  robot.release('rua');
  assert.equal(robot.state, 'RUN');
  assert.equal(robot.task, null);
  assert.ok(robot.acquire('workspace'));
  assert.equal(robot.state, 'RUN');
  assert.deepEqual([...robot.hold], data.qpos);
  robot.exit();
  assert.equal(robot.state, 'IDLE');
});

test('OS idle recording loops every 18 seconds', () => {
  assert.equal(idle.frames / idle.fps, 18);
});

test('default IDLE uses the OS absolute first frame, rate, velocity and both end effectors', () => {
  const elbow = idle.joints.indexOf('right_elbow_joint');
  for (const [end, dt, count] of [
    ['gripper', 0.002, 2],
    ['wuji_hand2', 0.001, 40],
  ]) {
    const hand = Array.from({ length: count }, (_, i) => i);
    const data = { time: 0, qpos: [-0.6], qvel: [0], ctrl: new Float64Array(count) };
    const meta = {
      joints: ['right_elbow_joint'],
      qadr: [0],
      dofs: [0],
      hand_a: [hand],
      end_effector: end,
      dt,
    };
    meta.hand_q = [hand.map((i) => i + 1)];
    meta.home = [-0.6];
    const robot = createRobot(meta, data);
    const joints = ['left', 'right'].flatMap((side) =>
      ['drive', 'left_rod', 'right_rod', 'left_finger', 'right_finger'].map(
        (name) => 'Cyan/' + side + '/dm_' + side + '_gripper_' + name + '_joint',
      ),
    );
    const model = {
      actuator_trnid: [0, -1, 5, -1],
      jnt_qposadr: [1, 3, 4, 5, 6, 2, 7, 8, 9, 10],
      jnt_range: joints.flatMap((name) => (name.includes('dm_right') ? [-0.0525, 0] : [0, 0.0525])),
    };
    robot.initialize(
      idle,
      { mj_id2name: (_, type, i) => joints[i], mj_name2id: (_, type, name) => joints.indexOf(name) },
      model,
    );
    if (end === 'gripper') {
      assert.ok(data.qpos[5] > 0 && data.qpos[9] < 0);
      assert.equal(data.qpos[3], data.qpos[4]);
      assert.equal(data.qpos[7], data.qpos[8]);
    }
    const row = robot.update();
    assert.equal(robot.state, 'IDLE');
    assert.equal(row.position[0], idle.position[elbow]);
    assert.equal(row.velocity[0], idle.velocity[elbow]);
    assert.deepEqual([...data.ctrl], [...idle[end].slice(0, count)]);
    data.time += dt;
    const u = dt * idle.fps;
    assert.equal(
      robot.update().position[0],
      idle.position[elbow] * (1 - u) + idle.position[elbow + idle.joints.length] * u,
    );
    data.time = idle.frames / idle.fps;
    assert.equal(robot.update().position[0], idle.position[elbow]);
    assert.ok(robot.acquire('playground'));
    assert.equal(robot.phase, 'enter_app');
  }
});

test('SIM ramps down, releases motor forces, then starts waist before arms', () => {
  const meta = {
    base: 1,
    wrists: [2, 3],
    joints: ['waist_yaw_joint', 'right_elbow_joint'],
    qadr: [1, 2],
    dofs: [1, 2],
    gains: [
      [20, 2],
      [10, 1],
    ],
    torque_limits: [
      [-20, 20],
      [-10, 10],
    ],
    home: [0, 0],
    dt: 0.002,
  };
  const xpos = new Float64Array(12);
  xpos[3 * meta.base + 2] = 0.72;
  for (const wrist of meta.wrists) xpos[3 * wrist + 2] = 0.72 + idle.desk + 0.1;
  const data = { time: -4, qpos: [0, 1, 2], qvel: [0, 1, 1], qfrc_bias: [0, 8, 6], xpos };
  const robot = createRobot(meta, data);
  robot.initialize(idle);
  data.qpos = [0, 1, 2];
  data.time = 1;
  robot.update();
  robot.standby();
  assert.equal(robot.state, 'BUSY');
  assert.equal(robot.status().phase, 'ramp_down');
  assert.equal(robot.acquire('playground'), false);
  const sample = (time) => {
    data.time = time;
    robot.update();
    const applied = [1, 0, 0];
    return [robot.ramp(applied), ...applied];
  };
  assert.deepEqual(sample(1), [1, 1, 6, 5]);
  assert.deepEqual(sample(3.5), [0.5, 1, 2, 2]);
  assert.deepEqual(sample(6), [0, 1, 0, 0]);
  assert.equal(robot.state, 'STBY');
  assert.equal(robot.status().hz, null);
  assert.equal(robot.acquire('teleop'), false);
  const restored = createRobot(meta, data);
  restored.initialize(idle);
  restored.restore(robot.checkpoint());
  assert.equal(restored.state, 'STBY');
  data.qpos[1] = 0.5;
  robot.idle(idle);
  assert.equal(robot.status().phase, 'ramp_up');
  assert.deepEqual(sample(6), [0, 1, 0, 0]);
  const waist = idle.position[idle.joints.indexOf('waist_yaw_joint')];
  const torque = (gain) => gain * (20 * (0.5 + gain * (waist - 0.5) - 0.5) + 8 - 2);
  assert.deepEqual(sample(8.5), [0, 1, torque(0.5), 0]);
  data.qpos[2] = 1;
  assert.deepEqual(sample(11), [0, 1, torque(1), 0]);
  assert.equal(sample(16)[0], 0.5);
  assert.equal(robot.status().phase, 'ramp_up');
  data.time = 21;
  assert.deepEqual(
    [...robot.update().position],
    [waist, idle.position[idle.joints.indexOf('right_elbow_joint')]],
  );
  assert.equal(robot.state, 'IDLE');
  assert.ok(robot.acquire('playground'));
});

test('hand power leaves independent lift and scene servos alone and restores model gains', () => {
  const model = {
    actuator_gainprm: new Float64Array(30).fill(2),
    actuator_biasprm: new Float64Array(30).fill(-3),
  };
  const initial = structuredClone(model);
  const power = servoPower(model, [0, 2]);
  power(0.5);
  assert.equal(model.actuator_gainprm[0], 1);
  assert.equal(model.actuator_biasprm[22], -1.5);
  power(0);
  assert.equal(model.actuator_gainprm[20], 0);
  assert.equal(model.actuator_gainprm[10], 2);
  assert.equal(model.actuator_biasprm[12], -3);
  power(1);
  assert.deepEqual(model, initial);
});

test('all workspace scenes include both local home pages, a single environment and working guide targets', () => {
  assert.ok(ids.length);
  for (const id of ids) {
    const config = JSON.parse(read(id + '/playground.json'));
    assert.equal(config.scene, 'scene/models/world.xml', id);
    assert.equal(config.objects, 'scene/models/objects.xml', id);
    if (config.demo) {
      const recording = JSON.parse(read(id + '/' + config.demo.replace(/^scene\//, '')));
      assert.ok(existsSync(new URL(id + '/' + recording.file.replace(/^scene\//, ''), scenes)), id);
    }
    let bindings;
    for (const lang of ['zh', 'en']) {
      const html = read(id + '/ui/home_' + lang + '.html');
      assert.ok(config.title[lang] && config.summary[lang], id);
      assert.equal(config.home.replace('{lang}', lang), 'scene/ui/home_' + lang + '.html');
      assert.match(html, /<h1>.+<\/h1>/, id);
      for (const [, name] of html.matchAll(/data-icon="([^"]+)"/g)) {
        assert.ok(
          Object.hasOwn(customIcons, name) ||
            existsSync(new URL('../ui/icons/' + name + '.svg', scenes)) ||
            existsSync(new URL('../../node_modules/@icon-park/svg/es/icons/' + name + '.js', scenes)),
          id + ': ' + name,
        );
      }
      const controls = [
        ...html.matchAll(/(?:href|data-command|data-state|data-run)="[^"]+"|<section data-panel/g),
      ]
        .map((m) => m[0])
        .sort();
      if (bindings) assert.deepEqual(controls, bindings, id + ' bilingual controls');
      bindings = controls;
      for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) {
        assert.match(target, /^(?:teleop(?:\/headset)?|demo|chat|workspace|file\/.+)$/, id);
        if (target.startsWith('teleop')) assert.ok(config.teleop, id);
      }
      assert.equal(html.includes('href="#teleop"'), config.teleop, id);
      assert.equal(html.includes('href="#demo"'), Boolean(config.demo), id);
      assert.equal(
        html.includes('#file/notebook.ipynb'),
        existsSync(new URL(id + '/' + lang + '/notebook.ipynb', scenes)),
        id,
      );
    }
    assert.ok(!('effectors' in config || 'effector' in config), id);
    const [owner, ...parts] = config.model.split('/');
    const root = [owner, 'models', ...parts].join('/');
    const xml = read(config.mode === 'dynamics' ? '../notebook/templates/lift.xml' : root + '/world.xml');
    if (config.mode !== 'dynamics') {
      assert.doesNotMatch(xml, /name="base_link"|\/robot\/|#base_link/, id);
      assert.ok(!existsSync(new URL(root + '/hand', scenes)), id);
    }
    for (const [, include] of xml.matchAll(/<include file="([^"#]+)/g)) {
      const path = include.startsWith('/assets/models/')
        ? include.replace('/assets/models/', '../notebook/templates/')
        : root + '/' + include;
      assert.ok(existsSync(new URL(path, scenes)), id + ' ' + path);
    }
    const folder = [owner, 'runtime', ...parts, ''].join('/');
    assert.ok(!existsSync(new URL(folder + 'hand', scenes)), id);
    for (const file of ['scene.gltf', ...(config.resources ?? [])])
      assert.ok(JSON.parse(read(folder + file)), id);
  }
});

test('workspace ZIP carries both languages, private scripts and binary assets', async () => {
  const files = new Map([
    ['playground.json', read('A11_supermarket/playground.json')],
    ['scene/ui/home_zh.html', read('A11_supermarket/ui/home_zh.html')],
    ['scene/ui/home_en.html', '<h1>Edited</h1>'],
    ['scene/scripts/index.js', read('A11_supermarket/scripts/index.js')],
    ['scene/assets/mesh.bin', Uint8Array.of(0, 255, 42)],
  ]);
  const entries = unzipSync(await archiveWorkspace({ files }));
  assert.deepEqual(Object.keys(entries), [...files.keys()]);
  for (const [name, value] of files) {
    assert.deepEqual(typeof value === 'string' ? strFromU8(entries[name]) : entries[name], value);
  }
});

test('catalog and recorder discover the declared capabilities and keep labs separate', async (t) => {
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: false,
    resolve: { alias: { '@lite/shared': '/src/scenes/shared', '@lite/locales': '/src/locales' } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { entries, sceneEntry } = await server.ssrLoadModule('/src/scenes/index.js');
  const { recordingSpecs } = await server.ssrLoadModule('/resources/recorder/specs.js');
  const { configuredEntry, projectEnvironment } = await server.ssrLoadModule('/src/workspace/config.js');
  const { scriptSources, validateScripts } = await server.ssrLoadModule('/src/workspace/modules.js');
  const folders = readdirSync(scenes).filter(
    (id) => id !== 'blank' && existsSync(new URL(id + '/playground.json', scenes)),
  );
  assert.deepEqual(
    entries.map((entry) => entry.id),
    folders.sort(),
  );
  assert.equal(sceneEntry('blank'), undefined);
  for (const entry of entries) {
    const { id, config } = entry;
    assert.equal(entry.teleop, config.teleop, id);
    assert.equal(entry.sim2real, config.real, id);
    assert.equal(recordingSpecs.has(id), Boolean(config.teleop && config.recording), id);
    for (const lang of ['zh', 'en']) assert.ok(config.title[lang] && config.summary[lang], id);
    if (id.startsWith('D')) {
      assert.equal(entry.workspace, false);
      assert.ok(['motion', 'video'].includes(entry.lab), id);
      assert.equal(typeof entry.load, 'function');
      assert.equal(typeof entry.loadStudio, 'function');
      for (const lang of ['zh', 'en']) assert.ok(read(id + '/ui/home_' + lang + '.html').trim());
      continue;
    }
    assert.equal(entry.workspace, true, id);
    assert.ok(config.model === id || config.model.startsWith('shared/'), id);
    const scripts = new Map();
    for (const [path, load] of scriptSources(id)) {
      const source = await load();
      assert.equal(source, read(id + path.slice('scene'.length)), path);
      scripts.set(path, source);
    }
    await validateScripts(scripts);
    for (const lang of ['zh', 'en']) {
      const home = read(id + '/ui/home_' + lang + '.html');
      const buttons = [...home.matchAll(/data-command="([^"]+)"/g)].map((match) => match[1]);
      if (!buttons.length) continue;
      const { sceneCommand } = await server.ssrLoadModule('/src/scenes/' + id + '/scripts/index.js');
      const schema = z.strictObject(sceneCommand.schema(z));
      for (const action of buttons) {
        const args = action === 'belt' ? { action, running: false } : { action };
        const input = schema.parse(args);
        assert.ok(sceneCommand.message(input, {}).type, id + ' ' + action);
      }
    }
    assert.equal(projectEnvironment(config).scene, entry.preview, id);
    const changed = configuredEntry(entry, JSON.stringify({ ...config, real: false, teleop: false }));
    assert.equal(changed.teleop, false);
    assert.equal(changed.sim2real, false);
    assert.equal(entry.config, config);
    assert.throws(() => configuredEntry(entry, JSON.stringify({ ...config, lab: 'motion' })));
  }
});

test('private glTF blocks resolve to one shared scene buffer and decode with meshopt', async () => {
  const { MeshoptDecoder } = await import('meshoptimizer/decoder');
  await MeshoptDecoder.ready;
  const models = new Set(ids.map((id) => JSON.parse(read(id + '/playground.json')).model));
  for (const id of models) {
    const [owner, ...parts] = id.split('/');
    const base = new URL([owner, 'runtime', ...parts, ''].join('/'), scenes);
    if (!existsSync(base)) continue;
    const path = new URL('meshes/geometry.bin', base);
    const bytes = existsSync(path) && readFileSync(path);
    let used = false;
    for (const file of readdirSync(base, { recursive: true }).filter((f) => f.endsWith('scene.gltf'))) {
      const url = new URL(file, base),
        doc = JSON.parse(readFileSync(url));
      for (const view of doc.bufferViews) {
        const block = view.extensions.EXT_meshopt_compression;
        const { uri, byteLength } = doc.buffers[block.buffer];
        if (!uri.includes('meshes/')) continue;
        used = true;
        assert.equal(new URL(uri, url).href, path.href);
        assert.equal(bytes.length, byteLength, id);
        assert.ok(block.byteOffset + block.byteLength <= bytes.length);
        assert.equal(block.count * block.byteStride, view.byteLength);
        const source = bytes.subarray(block.byteOffset, block.byteOffset + block.byteLength);
        MeshoptDecoder.decodeGltfBuffer(
          new Uint8Array(view.byteLength),
          block.count,
          block.byteStride,
          source,
          block.mode,
        );
      }
    }
    assert.equal(used, Boolean(bytes), id);
  }
});

test('lab previews map the desktop cycle onto the motion editor joint order', () => {
  const { robot } = JSON.parse(read('D01_motion_generation/runtime/physics.json'));
  const sample = idlePreview(idle, robot.joint_names);
  const pose = new Float64Array(robot.joint_names.length);
  const first = sample(0, pose).slice();
  assert.equal(
    first[robot.joint_names.indexOf('right_elbow_joint')],
    idle.position[idle.joints.indexOf('right_elbow_joint')],
  );
  assert.deepEqual(sample(idle.frames / idle.fps, pose), first);
  sample(1, pose);
  assert.notDeepEqual(pose, first);
  const offset = idle.fps * 40;
  assert.deepEqual([...pose.slice(19, 39)], [...idle.wuji_hand2.slice(offset + 20, offset + 40)]);
  assert.deepEqual([...pose.slice(39)], [...idle.wuji_hand2.slice(offset, offset + 20)]);
});

test('release waits for current pose hold and keeps Playground running for the next owner', async () => {
  const data = { time: 0, qpos: [0, 0], qvel: [0, 0], ctrl: [] };
  const robot = createRobot({
    joints: ['right_shoulder_pitch_joint', 'left_shoulder_pitch_joint'],
    groups: { right_arm: [0], left_arm: [1] },
    qadr: [0, 1], dofs: [0, 1], home: [0, 0], dt: 0.002,
  }, data);
  robot.initialize(idle);
  assert.throws(() => robot.compensate('left'));
  assert.ok(robot.acquire('workspace'));
  data.time = 6;
  robot.update();
  robot.hold[1] = 0.37;
  robot.compensate('right');
  assert.throws(() => robot.compensate('left'));
  const saved = structuredClone(robot.checkpoint());
  assert.throws(() => robot.release('workspace'));
  robot.exit();
  assert.equal(robot.compensatedArm, null);
  robot.restore(saved);
  data.time += 900;
  assert.equal(robot.update(), null);
  assert.ok(robot.acquire('workspace'));
  assert.equal(robot.acquire('agent'), false);
  assert.equal(robot.state, 'RUN');
  assert.equal(robot.task, 'workspace');
  assert.equal(robot.hold[1], 0.37);
  assert.deepEqual([...robot.guided], [1, 0]);
  assert.equal(robot.stiffness, 0);
  data.qpos[0] = 0.62;
  const ready = robot.holdPosition('right');
  data.time += 0.2;
  robot.update();
  assert.ok(Math.abs(robot.stiffness - 0.5) < 1e-8);
  assert.equal(robot.acquire('agent'), false);
  data.time += 0.21;
  robot.update();
  await ready;
  robot.release('workspace');
  assert.equal(robot.state, 'RUN');
  assert.equal(robot.task, null);
  assert.ok(robot.acquire('agent'));
  assert.deepEqual([...robot.hold], [0.62, 0.37]);
  assert.equal(robot.stiffness, 1);
  assert.deepEqual([...robot.guided], [0, 0]);
});
