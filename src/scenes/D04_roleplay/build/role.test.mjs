import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { motionMixer } from '../motion.js';
import { dialogue } from '../dialogue.js';
import { seed, projects, loadProject, exampleFiles } from '../projects.js';
import { sessionConfig } from '../live.js';

const robot = { joint_names: ['neck', 'arm'], home: [0, 0.1], lower: [-0.8, -1], upper: [0.8, 1] };
const nod = { seconds: 1, tracks: { neck: [0, 0.6, 0] } };
const wave = { seconds: 1, tracks: { arm: [0, 0.4, 0] } };

test('mix simultaneous joints, clamp overlaps and transition to the next clip', () => {
  const mixer = motionMixer(robot, { nod, wave, tilt: nod });
  mixer.play([['nod', 'wave', 'tilt'], ['wave']]);
  assert.deepEqual([...mixer.step(0.5)], [0.8, 0.5]);
  assert.deepEqual([...mixer.step(1)], [0, 0.5]);
  mixer.play([]);
  assert.deepEqual([...mixer.step(0)], [0, 0.5]);
  assert.deepEqual([...mixer.step(0.3)], robot.home);
  assert.equal(mixer.running, false);
  assert.throws(() => mixer.play([['missing']]));
  assert.throws(() => motionMixer(robot, { invalid: { seconds: 1, tracks: { neck: [0, 2] } } }));
});
test('seed editable actions and allow bare projects without a kiosk or actions', () => {
  const files = seed('test', '小雨', '你是小雨');
  assert.equal(projects(files).get('test'), '小雨');
  assert.ok(JSON.parse(files.get('roles/test/actions.json')).breathe);
  files.set('roles/test/actions.json', '{}');
  const { role, mixer } = loadProject(files, 'test', robot);
  assert.deepEqual([...mixer.step(0.1)], robot.home);
  assert.equal(role.panel, undefined);
  assert.throws(() => seed('../other', 'test', 'test'));
  const spec = { ...role, panel: '../atelier/index.html' };
  files.set('roles/test/role.json', JSON.stringify(spec));
  assert.throws(() => loadProject(files, 'test', robot), /Missing file/);
  delete spec.panel;
  spec.tools = { charge: { url: 'http://example.com', description: 'Test' } };
  files.set('roles/test/role.json', JSON.stringify(spec));
  assert.throws(() => loadProject(files, 'test', robot), /HTTPS/);
});
test('built-in roles resolve their actions, scripts, business kiosk and shared Live context', () => {
  const sources = {};
  for (const id of ['atelier', 'lobby', 'orbit']) {
    const dir = new URL('../examples/' + id + '/', import.meta.url);
    for (const file of readdirSync(dir))
      sources['./examples/' + id + '/' + file] = readFileSync(new URL(file, dir), 'utf8');
  }
  const files = exampleFiles(sources);
  for (const id of projects(files).keys()) {
    const actions = JSON.parse(files.get('roles/' + id + '/actions.json'));
    const joint_names = Object.values(actions).flatMap((action) => Object.keys(action.tracks));
    const { role } = loadProject(files, id, { joint_names, home: joint_names.map(() => 0) });
    assert.match(files.get(role.panel), /lite\s*\.scene\(/);
    assert.equal(actions.talk.speaking, true);
    for (const side of ['left', 'right']) {
      const arm = actions['explain_' + side];
      assert.equal(arm.loop, true);
      assert.ok(Object.keys(arm.tracks).every((joint) => joint.startsWith(side + '_')));
    }
    const config = sessionConfig({ model: 'test', apiKey: 'unused-secret' }, role, [
      { role: 'user', text: 'Hello' },
      { role: 'assistant', text: 'Hi' },
    ]);
    assert.deepEqual(
      config.input.map((item) => item.content[0].type),
      ['input_text', 'output_text'],
    );
    assert.ok(config.instructions.includes(role.persona));
    assert.match(config.instructions, /Actively delegate/);
    assert.match(config.instructions, /explain_left/);
    assert.equal(config.delegation.type, 'client');
    assert.ok(!JSON.stringify(config).includes('unused-secret'));
  }
});
function client(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const delegated = [],
    missing = [];
  const chat = dialogue({
    line: () => () => {},
    delegate: (...args) => delegated.push(args),
    missing: (id) => missing.push(id),
  });
  const delegate = (id) =>
    chat.receive({
      type: 'session.delegation.created',
      offset_ms: 1000,
      delegation: { id, target: 'client' },
    });
  const say = (delta, event_id, start_ms = 600) =>
    chat.receive({
      type: 'session.input_transcript.delta',
      delta,
      event_id,
      start_ms,
      end_ms: start_ms + 150,
    });
  return { chat, delegate, say, delegated, missing, tick: (ms) => t.mock.timers.tick(ms) };
}
test('typed input and voice transcripts never initiate backend work on their own', (t) => {
  const { chat, delegate, delegated, tick } = client(t);
  chat.add('user', '帮我选花');
  tick(600);
  assert.equal(delegated.length, 0);
  delegate('one');
  delegate('one');
  tick(300);
  assert.deepEqual(delegated, [['one', [{ role: 'user', text: '帮我选花' }], false]]);
  delegate('one');
  tick(300);
  assert.equal(delegated.length, 1);
});
test('late transcript is coalesced once. Pause cancels pending jobs and history cannot replay them', (t) => {
  const { chat, delegate, delegated, say, tick, missing } = client(t);
  delegate('one');
  tick(600);
  say('开', 'a');
  say('开', 'a');
  say('门', 'b');
  tick(300);
  assert.equal(delegated[0][1][0].text, '开门');
  delegate('two');
  tick(3600);
  assert.deepEqual(missing, ['two']);
  say('关门', 'c');
  delegate('three');
  chat.stop();
  tick(3600);
  delegate('four');
  tick(3600);
  assert.equal(delegated.length, 1);
  assert.deepEqual(missing, ['two', 'four']);
});
test('a new utterance does not satisfy an expired delegation', (t) => {
  const { delegate, say, tick, missing, delegated } = client(t);
  delegate('old');
  say('新的订单', 'a', 4000);
  tick(300);
  assert.deepEqual(missing, ['old']);
  assert.equal(delegated.length, 0);
});

test('a delayed delegation cannot act on an earlier conversation turn', (t) => {
  const { chat, delegate, say, tick, missing, delegated } = client(t);
  say('earlier utterance', 'a', 150);
  chat.receive({
    type: 'session.delegation.created',
    offset_ms: 8400,
    delegation: { id: 'stale', target: 'client' },
  });
  tick(3600);
  chat.add('user', 'earlier typed message');
  tick(5100);
  delegate('late');
  tick(3600);
  assert.deepEqual(missing, ['stale', 'late']);
  assert.deepEqual(delegated, []);
});

test('crown tracks the shell centre through pitch and yaw and unmounts with the scene', async () => {
  const { Group, BoxGeometry, Mesh, Vector3 } = await import('three');
  const { decorate } = await import('../decor.js');
  const scene = new Group(),
    head = new Group();
  scene.name = 'mujoco';
  head.userData.name = 'head_pitch_link';
  scene.add(head);
  const shell = new Mesh(new BoxGeometry(0.128, 0.16, 0.124));
  shell.userData.mujoco_geom = 0;
  shell.position.set(-0.014, -0.0235, 0.071);
  shell.rotation.x = Math.PI / 2;
  shell.updateMatrix();
  head.add(shell);
  const decor = decorate({ scene, bodies: [head] }, [
    { shape: 'ball', size: [0.01, 0, 0], position: [0, 0, 0.01], body: 'crown' },
  ]);
  const ornament = head.getObjectByName('crown').children[0];
  for (const [pitch, yaw] of [
    [0, 0],
    [0.25, 0],
    [-0.045, 0.33],
    [0.18, -0.33],
  ]) {
    head.rotation.set(0, pitch, yaw);
    const expected = shell.localToWorld(new Vector3(0, 0.09, 0));
    assert.ok(ornament.getWorldPosition(new Vector3()).distanceTo(expected) < 1e-7);
  }
  decor.dispose();
  assert.deepEqual(head.children, [shell]);
  shell.geometry.dispose();
  shell.material.dispose();
});

test('speech loops, expressions replace just their joints and foreground motions take priority', () => {
  const talk = { ...nod, loop: true, speaking: true, tracks: { ...nod.tracks, ...wave.tracks } };
  const left = { ...wave, loop: true, tracks: { arm: [0, -0.6, 0] } };
  const mixer = motionMixer(robot, { talk, left, nod });
  assert.equal(mixer.express(['left']), false);
  mixer.speaking(true);
  assert.deepEqual([...mixer.step(1.5)], [0.6, 0.5]);
  assert.equal(mixer.express(['left']), true);
  assert.deepEqual([...mixer.step(2.5)], [0, -0.5]);
  const pose = mixer.step(0.25);
  assert.ok(Math.abs(pose[0] - 0.3) < 1e-8 && Math.abs(pose[1] + 0.2) < 1e-8);
  mixer.play([['nod']]);
  assert.equal(mixer.express(['left']), false);
  assert.deepEqual([...mixer.step(0.5)], [0.6, 0.1]);
  mixer.speaking(false);
  assert.equal(mixer.running, true);
  assert.deepEqual([...mixer.step(1)], robot.home);
  mixer.play([['left']], true);
  assert.deepEqual([...mixer.step(10.5)], [0, -0.5]);
  assert.deepEqual(mixer.looping, ['left']);
  assert.throws(() => mixer.play([['nod']], true));
  assert.throws(() => mixer.play([['left'], ['left']], true));
  mixer.play([]);
  assert.deepEqual([...mixer.step(0.3)], robot.home);
  assert.throws(() => motionMixer(robot, { talk, other: talk }));
  assert.throws(() => motionMixer(robot, { talk: { ...talk, loop: false } }));
});

test('Live can request expression during its own speech without authorizing scene operations', (t) => {
  const speech = [],
    jobs = [],
    receipts = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const chat = dialogue({
    line: () => () => {},
    speech: (active) => speech.push(active),
    delegate: (...args) => jobs.push(args),
    acknowledge: (id) => receipts.push(id),
    missing: () => assert.fail('unexpected expiry'),
  });
  const speak = (delta) => chat.receive({ type: 'session.output_transcript.delta', delta });
  const handoff = { type: 'session.delegation.created', delegation: { id: 'greet', target: 'client' } };
  speak('请');
  chat.receive(handoff);
  chat.receive(handoff);
  speak('进');
  t.mock.timers.tick(280);
  assert.deepEqual(jobs, [['greet', [{ role: 'assistant', text: '请进' }], true]]);
  assert.deepEqual(receipts, ['greet']);
  assert.deepEqual(speech, [true]);
  t.mock.timers.tick(1200);
  assert.deepEqual(speech, [true, false]);
  speak('我来介绍');
  chat.add('user', '等等');
  assert.deepEqual(speech, [true, false, true, false]);
  speak('好的');
  chat.stop();
  t.mock.timers.tick(5000);
  assert.deepEqual(speech, [true, false, true, false, true, false]);
  assert.equal(jobs.length, 1);
});

test('low effort model selects a silent expression and interrupted or superseded decisions cannot play', async (t) => {
  const { harness } = await import('../harness.js');
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => JSON.stringify({ llm: { apiKey: 'mock', model: 'gpt-6-luna', protocol: 'responses' } }),
    },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
  });
  const requests = [],
    traces = [];
  const actions = { nod, custom: { ...wave, loop: true, description: 'Friendly explanation' } };
  const mixer = motionMixer(robot, actions);
  const engine = harness({
    role: { persona: 'A thoughtful guide', actions, state: {}, tools: {} },
    mixer,
    model: () => ({ id: 'gpt-6-luna' }),
    trace: (key, input) => {
      traces.push([key, input]);
      return () => {};
    },
  });
  t.after(() => engine.cancel());
  let hold;
  const decision = { tone: 'warm', actions: ['custom'] };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push(JSON.parse(init.body));
    if (hold) await hold.promise;
    return Response.json({
      id: 'resp_mock',
      object: 'response',
      status: 'completed',
      created_at: 1000000000,
      model: 'gpt-6-luna',
      output: [
        {
          type: 'function_call',
          name: 'express',
          call_id: 'call_1',
          id: 'fc_1',
          arguments: JSON.stringify(decision),
          status: 'completed',
        },
      ],
      usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
    });
  });
  const history = [{ role: 'user', text: 'Hi' }];
  assert.equal(await engine.respond(history, false), undefined);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].reasoning.effort, 'low');
  assert.match(JSON.stringify(requests[0].input), /Friendly explanation/);
  assert.equal(traces.length, 0);
  engine.speech(true);
  assert.deepEqual(traces, [['express', decision]]);
  assert.deepEqual([...mixer.step(1.5)], [0, 0.5]);
  await engine.respond(history, true);
  assert.deepEqual(
    requests[1].tools.map((tool) => tool.name),
    ['express'],
  );
  hold = Promise.withResolvers();
  const late = engine.respond(history, false);
  await new Promise((resolve) => setImmediate(resolve));
  engine.speech(false);
  engine.speech(true);
  hold.resolve();
  await late;
  assert.equal(traces.length, 2);
  await engine.invoke('gesture', { sequence: [['custom']], loop: true });
  await engine.respond(history, true);
  assert.equal(requests.length, 3);
  assert.deepEqual(mixer.looping, ['custom']);
  engine.cancel();
  assert.equal(mixer.running, false);
});
