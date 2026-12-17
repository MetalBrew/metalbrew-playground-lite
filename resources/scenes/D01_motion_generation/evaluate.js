import { createPoseTransition } from '../../../src/simulation/pose-transition.js';
import { createStudioRuntime } from '../../../src/scenes/D01_motion_generation/studio/runtime.js';
import { createSpeechRuntime } from '../../../src/scenes/D01_motion_generation/studio/speech-runtime.js';
import { minimaxModel, normalizeMinimax } from '../../../src/scenes/D01_motion_generation/studio/minimax-spec.js';
import { normalizeLines, speechScript } from '../../../src/scenes/D01_motion_generation/studio/speech-data.js';
import { createPresetLoader, presetRow } from '../../../src/scenes/D01_motion_generation/studio/presets.js';
import { formatDirect } from '../../../src/scenes/D01_motion_generation/studio/direct.js';
import { packPreset } from './preset.js';
import { createHarness } from '../../../src/scenes/D01_motion_generation/studio/harness.js';
import { commitMotion, deliverMotion, studioState as state } from '../../../src/scenes/D01_motion_generation/studio/store.js';
import { sceneEntry, loadScene } from '../../../src/scenes/index.js';

export async function evaluate(config, notify = () => {}, prepare = false) {
  const entry = sceneEntry('D01_motion_generation'), page = await loadScene(entry.id);
  let loads = 0;
  const live = [];
  let snapshot, playbackTime = 0;
  const runtime = createStudioRuntime(entry.studio, 1, { message(data) {
    if (data.type === 'loaded') loads++;
    else if (data.type === 'motion') live.push(data);
    else if (data.type === 'snapshot') snapshot = data.poses;
    else if (data.type === 'playback') playbackTime = data.time;
  }, error(error) { notify({ error: error.message }); } });
  const speech = createSpeechRuntime();
  let presets;
  async function dialogueFor(example) {
    if (!example.speech) return;
    const saved = await presets.load(presetRow(example)).catch(() => null);
    const meta = saved?.metadata.speech;
    if (example.speechModel === minimaxModel) {
      // Keep the exact recording used for choreography. Re-synthesis changes the timing.
      const script = normalizeMinimax(example.speech);
      const snapshot = lines => JSON.stringify(lines.map(line => Object.entries(line).sort(([a], [b]) => a.localeCompare(b))));
      check(`speech:${example.id}`, meta?.model === minimaxModel && meta.lines.every(line => line.words.length) &&
        snapshot(speechScript(meta)) === snapshot(script));
      return { meta, audio: saved.audio };
    }
    const lines = normalizeLines(example.speech);
    if (meta && lines.length === meta.lines.length && lines.every((line, index) =>
      Object.entries(line).every(([key, value]) => JSON.stringify(meta.lines[index][key]) === JSON.stringify(value)))) {
      return { meta, audio: saved.audio };
    }
    return speech.synthesize(example.speech);
  }
  const results = [], sessions = [], presetFiles = {};
  const pack = (action) => ({ id: action.id, metadata: action.metadata, source: action.source, npz: action.npz, audio: action.audio });
  function output() {
    return { passed: true, results, sessions, presetFiles, actions: state.actions.map((a) => ({ metadata: a.metadata, source: a.source, npzBase64: a.npz.toBase64(), report: a.report })) };
  }
  function check(name, passed, detail = null) {
    results.push({ name, passed, detail }); notify({ name, passed });
    if (!passed) throw new Error(`${name}: ${JSON.stringify(detail)}`);
  }
  try {
    const { robot } = await runtime.ready;
    presets = createPresetLoader(entry.id, robot);
    const motions = await (await fetch(new URL('./motions.json', import.meta.url))).json();
    for (const example of page.examples) example.source = formatDirect(motions[example.id.slice(5)]);
    const compile = source => runtime.call('compile', { source });
    const transform = value => runtime.call('transform', value);
    const compose = value => runtime.call('music', value);
    state.actions = []; state.drafts.clear();
    const harnessOptions = { robot, skills: page.skills, robotGuide: page.robotGuide, examples: page.examples, actions: () => state.actions, compile, transform, compose, deliver: (input, signal) => deliverMotion(input, runtime, signal) };
    for (const example of page.examples) {
      const result = await compile(example.source);
      check(`demo:${example.id}`, result.report.passed, result.report.errors);
      const dialogue = await dialogueFor(example);
      const duration = result.report.metrics.duration;
      const music = example.music && await compose({ ...example.music, duration });
      if (music || example.effects) result.mix = await runtime.call('mix', { music, audio: dialogue?.audio, duration, effects: example.effects });
      if (music) delete music.samples;
      if (prepare) presetFiles[example.id] = packPreset({ source: example.source, ...result, music, speech: dialogue?.meta, audio: dialogue?.audio }).toBase64();
      const action = commitMotion({ name: example.name, source: example.source, result, music, speech: dialogue });
      action.readonly = true;
    }
    for (const [name, code] of [['syntax', 'def generate(:'], ['runtime', 'motion = missing_name']]) {
      const rejected = await transform({ code, motion: {}, reference: null }).then(() => false, () => true);
      check(`diagnostic:python-${name}`, rejected);
    }
    const track = (angle) => JSON.stringify({ duration: 6, loop: false, tracks: { right_shoulder_roll_joint: [[0, -.18], [3, angle], [6, -.18]] } });
    for (const [name, source, code] of [
      ['json', '{', 'direct_input'],
      ['shape', '{"duration":3,"loop":false,"tracks":{}}', 'direct_input'],
      ['limit', track(100), 'direct_input'],
      ['collision', track(1.5), 'collision'],
    ]) {
      const result = await compile(source);
      check(`diagnostic:${name}`, !result.report.passed && result.report.errors.some((e) => e.code === code), result.report);
    }
    const touch = (angle, t) => compile(JSON.stringify({ duration: 1, loop: false, tracks: {
      right_shoulder_roll_joint: [[0, -.18], [t, angle], [1, -.18]],
    } }));
    const gentle = await touch(-.01, .5);
    check('contact:gentle', gentle.report.passed, gentle.report);
    const fast = await touch(-.01, .01);
    check('contact:fast', fast.report.errors.some(e => e.code === 'collision' &&
      e.distance >= e.limit && e.closing_speed > e.speed_limit), fast.report);
    const deep = await touch(.01, .5);
    check('contact:deep', deep.report.errors.some(e => e.code === 'collision' &&
      e.distance < e.limit && e.closing_speed <= e.speed_limit), deep.report);
    const original = state.actions[0];
    for (const action of [original, state.actions.find((entry) => entry.audio)].filter(Boolean)) {
      const archive = await runtime.call('export', [pack(action)]);
      const imported = await runtime.call('import', archive);
      check(`package:json${action.audio ? "-speech" : ""}-roundtrip`, imported.length === 1 && imported[0].source === action.source && imported[0].report.passed && imported[0].positions.every((q, i) => q === action.positions[i]) &&
        JSON.stringify(imported[0].metadata.speech) === JSON.stringify(action.metadata.speech) &&
        (action.audio ? imported[0].audio.length === action.audio.length && imported[0].audio.every((sample, index) => sample === action.audio[index]) : !imported[0].audio));
    }
    const incomplete = await compile(JSON.stringify({ duration: 1, loop: false, tracks: { head_pitch_joint: [[0, 0], [.5, .1]] } }));
    check('diagnostic:direct-incomplete-track', !incomplete.report.passed && incomplete.report.errors[0]?.path === 'tracks.head_pitch_joint');
    const elbow = 'right_elbow_joint';
    const pulse = (angle) => JSON.stringify({
      duration: 3, loop: false, tracks: { [elbow]: [[0, 0], [1.9, 0], [2.03, -angle], [2.2, 0], [3, 0]] },
    });
    const quick = await compile(pulse(.1737));
    const at = (result, frame) => result.positions[frame * robot.joint_names.length + robot.joint_names.indexOf(elbow)];
    check('direct:small-fast-turn', quick.report.passed && Math.abs(at(quick, 203) + .1737) < 1e-7, quick.report);
    const detail = await compile(JSON.stringify({ duration: .04, loop: true, tracks: {
      [elbow]: [[0, 0], [.01, -.12], [.02, 0], [.03, .12], [.04, 0]],
    } }));
    check('direct:fast-loop', detail.report.passed && [0, -.12, 0, .12, 0].every((v, i) => Math.abs(at(detail, i) - v) < 1e-10), detail.report);
    const seam = await compile(JSON.stringify({ duration: .4, loop: true, tracks: {
      [elbow]: [[0, 0], [.1, .1], [.3, -.1], [.4, 0]],
    } }));
    check('direct:moving-seam', seam.report.passed && at(seam, 1) > .009 &&
      Math.abs(at(seam, 1) + at(seam, 39)) < 1e-10, seam.report);
    const across = await compile(JSON.stringify({ duration: 1, loop: true, tracks: {
      [elbow]: [[0, 0], [.05, .8], [.95, -.8], [1, 0]],
    } }));
    check('direct:keyframes-across-seam', across.report.passed &&
      Math.abs(at(across, 1) + at(across, 99)) < 1e-8 && Math.abs(at(across, 5) - .8) < 1e-10 &&
      Math.abs(at(across, 95) + .8) < 1e-10, across.report);
    const sweep = (angle, duration) => compile(JSON.stringify({ duration, loop: false, tracks: {
      right_shoulder_pitch_joint: [[0, 0], [duration, -angle]],
    } }));
    const flick = await sweep(Math.PI / 18, .04);
    check('direct:small-fast-sweep', flick.report.passed && flick.report.metrics.max_speed > 5.99, flick.report);
    const gradual = await sweep(Math.PI / 2, 1.5);
    check('direct:large-slow-sweep', gradual.report.passed && gradual.report.metrics.max_speed > 1.57, gradual.report);
    const abrupt = await sweep(Math.PI / 2, .4);
    const shoulder = robot.joint_names.indexOf('right_shoulder_pitch_joint');
    const width = robot.joint_names.length;
    check('direct:large-fast-interpolation', abrupt.report.passed && abrupt.positions.length === 41 * width &&
      Array.from({ length: 41 }, (_, i) => i).every(i => {
        const u = i / 40;
        const expected = -Math.PI / 2 * u * u * (3 - 2 * u);
        return Math.abs(abrupt.positions[i * width + shoulder] - expected) < 1e-10;
      }), abrupt.report);
    const near = await sweep(Math.PI / 2 + .001, .4);
    check('direct:interpolation-continuous', near.report.passed && Math.abs(
      near.report.metrics.max_speed - abrupt.report.metrics.max_speed) < .02, near.report);
    const handDetail = await compile(JSON.stringify({ duration: .04, loop: true, tracks: {
      right_wrist_yaw_joint: [[0, 0], [.01, -.12], [.02, 0], [.03, .12], [.04, 0]],
    } }));
    check('direct:wrist-detail', handDetail.report.passed && handDetail.report.metrics.max_speed > 11.99, handDetail.report);
    // Exercise the REAL worker output locally, without a device or connection.
    runtime.send('reset', { motionEpoch: 1 });
    runtime.send('play', { track: 'detail', positions: detail.positions, loop: false, time: 0 });
    for (let i = 0; i < 100 && live.length < 7; i++) await new Promise(resolve => setTimeout(resolve, 10));
    runtime.send('motion-disconnect');
    runtime.send('reset', { motionEpoch: 0 });
    const lead = createPoseTransition(robot.home, detail.positions.slice(0, robot.joint_names.length), robot.joint_names);
    const start = live.findIndex(frame => frame.playing) - 1 + Math.ceil((lead?.duration || 0) * 100);
    check('real:direct-samples', [0, -.12, 0, .12, 0].every((v, i) =>
      Math.abs(live[start + i]?.positions[robot.joint_names.indexOf(elbow)] - v) < 1e-9),
      { start, lead: lead?.duration, live: live.map(frame => [frame.playing, frame.positions[robot.joint_names.indexOf(elbow)]]) });
    const tampered = original.source.replace('duration', 'invalid_duration');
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
    const hanging = transform({ code: 'while True:\n    pass', motion: {}, reference: null }).then(() => false, (error) => error.name === 'AbortError');
    setTimeout(() => runtime.cancel(), 120);
    check('cancel:reject-pending', await hanging);
    for (let i = 0; i < 200 && loads === beforeLoads; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    check('cancel:worker-recovered', loads > beforeLoads);
    check('cancel:compile-after-recovery', (await compile(original.source)).report.passed);
    const harness = createHarness({ ...harnessOptions, measure: (poses) => runtime.call('measure_pose', poses), synthesize: speech.synthesize });
    const directTurn = author => harness.run({ session: { messages: [] }, signal: new AbortController().signal, event() {}, author });
    const repaired = await directTurn(async call => {
      const draft = { name: '避碰测试', action_id: '', base_version: 0 };
      const feedback = await call('deliver_motion', { ...draft, ...JSON.parse(track(1.5)) });
      check('agent:collision-feedback', feedback.errors.some(e =>
        e.code === 'collision' && e.stage === 'reference' && e.first && e.second && Number.isFinite(e.time)));
      await call('edit_tracks', { edits: [{ joint: 'right_shoulder_roll_joint', start: 0, end: 6, samples: [[0, -.18], [3, -.3], [6, -.18]] }] });
      await call('deliver_motion', draft);
    });
    check('agent:collision-repair', repaired.delivered);
    const nod = { name: '直写测试', action_id: '', base_version: 0, duration: 3, loop: false, tracks: {
      head_pitch_joint: [[0, 0], [.5, -.03], [1.15, .14], [1.35, .14], [2.1, -.02], [2.65, 0], [3, 0]],
      head_yaw_joint: [[0, 0], [1.5, -.04], [3, 0]],
    } };
    const created = await directTurn(call => call('deliver_motion', nod));
    check('agent:direct-create', created.delivered && state.actions[0].metadata.name === nod.name);
    const updated = await directTurn(async call => {
      const { actions } = await call('list_files', {});
      const item = actions.find(a => a.name === nod.name);
      const { content } = await call('read_file', { path: item.motion_path });
      check('agent:direct-read', item.version === 1 && JSON.stringify(content.tracks) === JSON.stringify(nod.tracks));
      await call('deliver_motion', { name: item.name, action_id: item.id, base_version: item.version,
        edits: [{ joint: 'head_pitch_joint', start: 1, end: 1.5, samples: [[1.12, .11], [1.38, .11]] }] });
    });
    const revised = state.actions[0];
    const expected = { ...nod.tracks, head_pitch_joint: [[0, 0], [.5, -.03], [1.12, .11], [1.38, .11], [2.1, -.02], [2.65, 0], [3, 0]] };
    check('agent:direct-update', updated.delivered && revised.metadata.version === 2 && !revised.metadata.scripts &&
      JSON.stringify(JSON.parse(revised.source).tracks) === JSON.stringify(expected));
    await directTurn(async call => {
      const times = [0, .72, 1.5, 2.1, 3];
      const reach = { duration: 3, loop: false, tracks: {
        right_shoulder_pitch_joint: [[0, 0], [.72, .06], [2.1, -.25], [3, -.25]],
        right_elbow_joint: [[0, 0], [.83, .035], [2.35, -.1], [3, -.1]],
      } };
      await call('write_motion', reach);
      const sample = await call('measure_pose', { times });
      const heights = sample.poses.map(pose => pose.hands.right.palm[2]);
      check('agent:anticipation-and-follow-through', heights[1] < heights[0] && heights[2] > heights[1] && heights[4] > heights[3], heights);
      const pose = await call('measure_pose', { poses: [{ right_shoulder_pitch_joint: -.25, right_elbow_joint: -.1 }] });
      check('agent:pose-endpoint', Math.abs(heights[4] - pose.poses[0].hands.right.palm[2]) < .001);
      const saved = await call('measure_pose', { times, input_path: `/actions/${revised.id}/motion.json` });
      check('agent:sample-existing', saved.poses.every(pose => pose.hands.right.palm[2] === heights[0]));
      const invalid = await call('measure_pose', { times: [3.01] }).then(() => false, () => true);
      check('agent:sample-range', invalid);
    });
    const mixed = await harness.run({
      session: { messages: [] }, signal: new AbortController().signal, event() {},
      async author(call) {
        await call('run_python', { code: "assert reference is None\nmotion = dict(duration=3, loop=False, tracks={'head_pitch_joint': [[0,0],[3,0]]})" });
        await call('edit_tracks', { edits: [{ joint: 'head_pitch_joint', start: 1, end: 2, samples: [[1.5, .08]] }] });
        await call('run_python', { code: "motion['tracks']['head_pitch_joint'][1][1] *= .5" });
        const { music_id } = await call('compose_music', { source: 'export default song({ bpm: 100, bars: 1 }, { keys: note("c4 ~ e4 g4").sound("keys").gain(.5) });' });
        await call('run_python', { code: "assert music['tracks'] == ['keys'] and abs(music['events'][1][0] - 1.2) < .001\nassert check_sync([(1.5, 'head_pitch_joint', 'max')])['within_30ms'] == 1" });
        await call('deliver_motion', { name: '合成测试', action_id: '', base_version: 0, music_id });
      },
    });
    const action = state.actions[0];
    check('agent:python-json-delivery', mixed.delivered && JSON.parse(action.source).tracks.head_pitch_joint[1][1] === .04);
    await harness.run({
      session: { messages: [] }, signal: new AbortController().signal, event() {},
      async author(call) {
        const code = "assert music['tracks'] == ['keys']";
        await call('run_python', { input_path: `/actions/${action.id}/motion.json`, code });
        await call('read_track', { input_path: `/actions/${demo.id}/motion.json`, joint: 'head_pitch_joint', start: 0, end: 1 });
        await call('run_python', { input_path: '/work/motion.json', code });
        await call('write_motion', JSON.parse(action.source));
        await call('run_python', { code: 'assert music is None' });
        check('agent:draft-music-context', true);
      },
    });
    const [restored] = await runtime.call('import', await runtime.call('export', [pack(action)]));
    const mix = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(restored.mix.slice().buffer);
    check('package:walzer-roundtrip', action.sound.type === 'audio/flac' && !action.music.samples &&
      restored.music.timeline.events.length === 3 && restored.metadata.scripts.length === 3 &&
      mix.numberOfChannels === 2 && mix.duration === 3 && mix.getChannelData(0).some(value => Math.abs(value) > .01));
    if (config) {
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
      for (const side of ['right', 'left']) {
        const name = side === 'left' ? '左手协同开合' : '右手协同开合';
        const handSession = { messages: [{ role: 'user', content: `新建一个 4 秒的「${name}」。身体和另一只手保持不动。${side === 'left' ? '左' : '右'}手从自然张开开始，第 1–2 秒同时做轻微拇指收拢、食指弯曲和中指弯曲，停一下，再慢慢伸展回原位。各指留出间距。` }], events: [] };
        sessions.push(handSession);
        const abort = new AbortController(), timer = setTimeout(() => { abort.abort(); runtime.cancel(); }, 240000);
        try {
          const result = await harness.run({ config, session: handSession, signal: abort.signal, event(event) { if (event.type !== 'text') { handSession.events.push(event); notify({ side, type: event.type, name: event.name, state: event.state }); } } });
          const action = state.actions.find((a) => a.metadata.name === name);
          check(`agent:hand-${side}-delivery`, result.delivered && action?.report.passed);
          const group = new Set(robot.groups[`${side}_hand`]), width = robot.joint_names.length;
          const digits = ['thumb', 'index', 'middle'].map((finger) => robot.hands[side].fingers[finger].joints.map(({ column }) => column));
          const unchanged = action.positions.every((q, i) => group.has(i % width) || Math.abs(q - robot.home[i % width]) < 1e-8);
          const simultaneous = Array.from({ length: action.positions.length / width }, (_, frame) => digits.every((columns) => columns.some((column) => Math.abs(action.positions[frame * width + column] - robot.home[column]) > .05))).some(Boolean);
          check(`agent:hand-${side}-motion`, unchanged && simultaneous && action.report.metrics.duration === 4, { unchanged, simultaneous, duration: action.report.metrics.duration });
          const initial = snapshot;
          runtime.send('play', { track: action.id, positions: action.positions, loop: false, time: 0 });
          for (let i = 0; i < 150 && playbackTime < 1.7; i++) await new Promise((resolve) => setTimeout(resolve, 100));
          check(`agent:hand-${side}-playback`, playbackTime >= 1.7 && snapshot.some((value, i) => Math.abs(value - initial[i]) > .001), { playbackTime });
          runtime.send('reset');
        } finally { clearTimeout(timer); }
      }
    }
    return output();
  } catch (error) { return { passed: false, error: config?.apiKey ? error.message.replaceAll(config.apiKey, '[key]') : error.message, results, sessions }; }
  finally { speech.dispose(); presets?.dispose(); runtime.dispose(); }
}
