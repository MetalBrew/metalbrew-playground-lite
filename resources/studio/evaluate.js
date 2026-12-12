import { createStudioRuntime } from '../../src/studio/runtime.js';
import { createSpeechRuntime } from '../../src/studio/speech-runtime.js';
import { createExampleSpeechLoader } from '../../src/studio/speech-examples.js';
import { createHarness } from '../../src/studio/harness.js';
import { commitMotion, studioState as state } from '../../src/studio/store.js';
import { sceneEntry, loadScene } from '../../src/scenes/index.js';

export async function evaluate(config, notify = () => {}, prepare = false, variantsOnly = false) {
  const entry = sceneEntry('D01_motion_generation'), page = await loadScene(entry.id);
  let loads = 0;
  let snapshot, playbackTime = 0;
  const runtime = createStudioRuntime(entry.studio, 1, { message(data) {
    if (data.type === 'loaded') loads++;
    else if (data.type === 'snapshot') snapshot = data.poses;
    else if (data.type === 'playback') playbackTime = data.time;
  }, error(error) { notify({ error: error.message }); } });
  const speech = createSpeechRuntime(), exampleSpeech = createExampleSpeechLoader(entry.id, () => {});
  const results = [], sessions = [], dialogueFiles = {};
  const pack = (action) => ({ id: action.id, metadata: action.metadata, source: action.source, npz: Array.from(action.npz), audio: action.audio });
  function output() {
    return { passed: true, results, sessions, dialogueFiles, actions: state.actions.map((a) => ({ metadata: a.metadata, source: a.source, npzBase64: a.npz.toBase64(), report: a.report })) };
  }
  function check(name, passed, detail = null) {
    results.push({ name, passed, detail }); notify({ name, passed });
    if (!passed) throw new Error(`${name}: ${JSON.stringify(detail)}`);
  }
  try {
    const { robot, examples } = await runtime.ready;
    const compile = (source, mode) => runtime.call('compile', { source, mode });
    state.actions = []; state.drafts.clear();
    const harnessOptions = { robot, skills: page.skills, robotGuide: page.robotGuide, examples: page.examples, actions: () => state.actions, compile };
    const dialogues = new Map();
    for (const example of page.examples) {
      if (example.variantOf) {
        const variantHarness = createHarness({
          ...harnessOptions,
          deliver: (input) => commitMotion({ ...input, speech: dialogues.get(example.variantOf) }),
        });
        const { delivered } = await variantHarness.run({
          mode: example.mode, signal: new AbortController().signal, event: notify,
          async author(execute) {
            const name = example.name;
            if (example.mode === 'direct') {
              const result = await execute('deliver_direct_motion', { name, ...JSON.parse(example.source) });
              if (!result.id) throw new Error(JSON.stringify(result.errors));
              return;
            }
            const path = '/work/motion.py';
            await execute('write_file', { path, content: example.source });
            const result = await execute('run_python', { path });
            if (!result.passed) throw new Error(JSON.stringify(result.errors));
            await execute('deliver_motion', { path, name });
          },
        });
        const action = state.actions[0];
        check(`demo:${example.id}`, delivered && action.source === example.source && action.report.passed, action.report.errors);
        action.readonly = true;
        continue;
      }
      const result = variantsOnly
        ? examples?.find((entry) => entry.id === example.id && entry.source === example.source && entry.mode === example.mode)?.result
        : await compile(example.source, example.mode);
      if (!result) throw new Error(`Run a full --prepare for ${example.id}`);
      if (!variantsOnly) check(`demo:${example.id}`, result.report.passed, result.report.errors);
      const dialogue = prepare && !variantsOnly && example.speech ? await speech.synthesize(example.speech) : await exampleSpeech.load(example, speech.synthesize);
      if (dialogue) dialogues.set(example.id, dialogue);
      if (prepare && !variantsOnly && dialogue) dialogueFiles[example.id] = { meta: dialogue.meta, audio: dialogue.audio.toBase64() };
      const action = commitMotion({ name: example.name, source: example.source, result, speech: dialogue }); action.readonly = true;
    }
    if (variantsOnly) return output();
    const invalid = [
      ['syntax', 'def generate(:', 'python_syntax'],
      ['interface', 'x = 1', 'interface'],
      ['runtime', 'def generate(robot, fps=100):\n    return missing_name', 'python_runtime'],
      ['shape', 'def generate(robot, fps=100):\n    return {"joint_pos": [[0]*18]*2}', 'shape'],
      ['limit', 'def generate(robot, fps=100):\n    return {"joint_pos": [[100.0]*len(robot["joint_names"])]*2}', 'joint_limit'],
      ['collision', `import numpy as np\nfrom studio_motion import keyframes\ndef generate(robot, fps=100):\n    home = np.array(robot['home'], dtype=float)\n    pose = home.copy()\n    pose[robot['joint_names'].index('right_shoulder_roll_joint')] = 1.5\n    return {'joint_pos': keyframes([0, 3, 6], [home, pose, home], fps)}`, 'collision'],
      ['acceleration', `import numpy as np\ndef generate(robot, fps=100):\n    q = np.tile(np.array(robot['home'], dtype=float), (101, 1))\n    q[50, 0] += 0.5\n    return {'joint_pos': q}`, 'acceleration'],
    ];
    for (const [name, source, code] of invalid) {
      const result = await compile(source);
      check(`diagnostic:${name}`, !result.report.passed && result.report.errors.some((e) => e.code === code), result.report);
    }
    const original = state.actions[0];
    const direct = state.actions.find((action) => action.metadata.mode === 'direct');
    for (const action of [original, direct, state.actions.find((entry) => entry.audio)].filter(Boolean)) {
      const archive = await runtime.call('export', [pack(action)]);
      const imported = await runtime.call('import', archive);
      check(`package:${action.metadata.mode}${action.audio ? "-speech" : ""}-roundtrip`, imported.length === 1 && imported[0].source === action.source && imported[0].mode === action.metadata.mode && imported[0].report.passed && imported[0].positions.every((q, i) => q === action.positions[i]) &&
        JSON.stringify(imported[0].metadata.speech) === JSON.stringify(action.metadata.speech) &&
        (action.audio ? imported[0].audio.length === action.audio.length && imported[0].audio.every((sample, index) => sample === action.audio[index]) : !imported[0].audio));
    }
    const incomplete = await compile(JSON.stringify({ duration: 1, loop: false, tracks: { head_pitch_joint: [[0, 0], [.5, .1]] } }), 'direct');
    check('diagnostic:direct-incomplete-track', !incomplete.report.passed && incomplete.report.errors[0]?.path === 'tracks.head_pitch_joint');
    const elbow = 'right_elbow_joint';
    const pulse = (angle) => JSON.stringify({
      duration: 3, loop: false, tracks: { [elbow]: [[0, 0], [1.9, 0], [2.03, -angle], [2.2, 0], [3, 0]] },
    });
    const quick = await compile(pulse(.1737), 'direct');
    check('direct:small-fast-turn', quick.report.passed && quick.report.warnings.some((issue) =>
      issue.code === 'acceleration' && issue.value > 52 && issue.value < issue.limit && issue.local_span < .18), quick.report);
    const abrupt = await compile(pulse(.24), 'direct');
    check('direct:large-fast-turn', !abrupt.report.passed && abrupt.report.errors.some((issue) =>
      issue.code === 'acceleration' && issue.local_span >= .24 && issue.value > issue.limit), abrupt.report);
    const tampered = original.source.replace('def generate(', 'def renamed_generate(');
    const altered = await runtime.call('export', [{ ...pack(original), source: tampered }]);
    let mismatchRejected = false;
    try { await runtime.call('import', altered); } catch { mismatchRejected = true; }
    check('package:source-mismatch-rejected', mismatchRejected);
    const demo = state.actions[1];
    let readonlyRejected = false;
    try { commitMotion({ name: demo.metadata.name, source: demo.source, result: { ...demo }, actionId: demo.id, baseVersion: 1 }); } catch { readonlyRejected = true; }
    check('delivery:readonly-demo', readonlyRejected);
    const editable = commitMotion({ name: '手动副本', source: original.source, result: original });
    let conflictRejected = false;
    try { commitMotion({ name: editable.metadata.name, source: editable.source, result: editable, actionId: editable.id, baseVersion: 0 }); } catch { conflictRejected = true; }
    check('delivery:version-conflict', conflictRejected && editable.metadata.version === 1);
    const beforeLoads = loads;
    const hanging = compile('while True:\n    pass').then(() => false, (error) => error.name === 'AbortError');
    setTimeout(() => runtime.cancel(), 120);
    check('cancel:reject-pending', await hanging);
    for (let i = 0; i < 200 && loads === beforeLoads; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    check('cancel:worker-recovered', loads > beforeLoads);
    check('cancel:compile-after-recovery', (await compile(original.source)).report.passed);
    if (config) {
      const harness = createHarness({ ...harnessOptions, measure: (poses) => runtime.call('measure_pose', poses), synthesize: speech.synthesize, deliver: commitMotion });
      const session = { messages: [], events: [] }; sessions.push(session);
      const prompts = [
        '生成一个 8 秒的自然迎宾动作：右手向前抬起，挥手两次，并轻轻点一次头，最后自然收回。命名「迎宾招手」。',
        '更新刚才的「迎宾招手」为 10 秒，挥手幅度减小至三分之二并减慢，取消点头。替换同一动作。',
        '另建一个 6 秒的「礼貌鞠躬」动作，双臂安静保持，躯干缓慢前倾并略微低头，停顿后自然回正。',
      ];
      for (const [i, prompt] of prompts.entries()) {
        session.messages.push({ role: 'user', content: prompt });
        const abort = new AbortController(), timer = setTimeout(() => { abort.abort(); runtime.cancel(); }, 240000);
        try {
          const result = await harness.run({ config, session, signal: abort.signal, event(event) { if (event.type !== 'text') { session.events.push(event); notify({ turn: i + 1, type: event.type, name: event.name, state: event.state }); } } });
          check(`agent:turn-${i + 1}`, result.delivered);
        } finally { clearTimeout(timer); }
      }
      const wave = state.actions.find((a) => a.metadata.name === '迎宾招手'), bow = state.actions.find((a) => a.metadata.name === '礼貌鞠躬');
      check('agent:updates-original', wave?.metadata.version === 2 && wave.report.metrics.duration === 10);
      check('agent:creates-independent-motion', bow?.metadata.version === 1 && bow.report.passed);
      const head = robot.joint_names.indexOf('head_pitch_joint');
      check('agent:removed-nod', wave.positions.every((q, i) => i % robot.joint_names.length !== head || Math.abs(q - robot.home[head]) < 1e-8));
      for (const [mode, side] of [['script', 'right'], ['direct', 'left']]) {
        const name = side === 'left' ? '左手协同开合' : '右手协同开合';
        const handSession = { messages: [{ role: 'user', content: `新建一个 4 秒的「${name}」。身体和另一只手保持不动。${side === 'left' ? '左' : '右'}手从自然张开开始，第 1–2 秒同时做轻微拇指收拢、食指弯曲和中指弯曲，停一下，再慢慢伸展回原位。各指留出间距。` }], events: [] };
        sessions.push(handSession);
        const abort = new AbortController(), timer = setTimeout(() => { abort.abort(); runtime.cancel(); }, 240000);
        try {
          const result = await harness.run({ config, session: handSession, mode, signal: abort.signal, event(event) { if (event.type !== 'text') { handSession.events.push(event); notify({ mode, type: event.type, name: event.name, state: event.state }); } } });
          const action = state.actions.find((a) => a.metadata.name === name);
          check(`agent:hand-${mode}-delivery`, result.delivered && action?.metadata.mode === mode && action.report.passed);
          const group = new Set(robot.groups[`${side}_hand`]), width = robot.joint_names.length;
          const digits = ['thumb', 'index', 'middle'].map((finger) => robot.hands[side].fingers[finger].joints.map(({ column }) => column));
          const unchanged = action.positions.every((q, i) => group.has(i % width) || Math.abs(q - robot.home[i % width]) < 1e-8);
          const simultaneous = Array.from({ length: action.positions.length / width }, (_, frame) => digits.every((columns) => columns.some((column) => Math.abs(action.positions[frame * width + column] - robot.home[column]) > .05))).some(Boolean);
          check(`agent:hand-${mode}-motion`, unchanged && simultaneous && action.report.metrics.duration === 4, { unchanged, simultaneous, duration: action.report.metrics.duration });
          const initial = snapshot;
          runtime.send('play', { track: action.id, positions: action.positions, loop: false, time: 0 });
          for (let i = 0; i < 150 && playbackTime < 1.7; i++) await new Promise((resolve) => setTimeout(resolve, 100));
          check(`agent:hand-${mode}-playback`, playbackTime >= 1.7 && snapshot.some((value, i) => Math.abs(value - initial[i]) > .001), { playbackTime });
          runtime.send('reset');
        } finally { clearTimeout(timer); }
      }
    }
    return output();
  } catch (error) { return { passed: false, error: config?.apiKey ? error.message.replaceAll(config.apiKey, '[key]') : error.message, results, sessions }; }
  finally { speech.dispose(); exampleSpeech.dispose(); runtime.dispose(); }
}
