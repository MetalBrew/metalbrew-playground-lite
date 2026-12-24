import { createPoseTransition } from '../../../simulation/pose-transition.js';
import { createStudioRuntime } from '../studio/runtime.js';
import { createSpeechRuntime } from '../studio/speech-runtime.js';
import { minimaxModel, normalizeMinimax } from '../studio/minimax-spec.js';
import { normalizeLines, speechScript } from '../studio/speech-data.js';
import { createPresetLoader, presetRow } from '../studio/presets.js';
import { formatDirect } from '../studio/direct.js';
import { packPreset } from './preset.js';
import { evaluationAgent } from './evaluation-agent.js';
import { commitMotion, studioState as state } from '../studio/store.js';
import { sceneEntry } from '../../../scenes/index.js';

export async function evaluate(config, notify = () => {}, prepare = false) {
  const entry = sceneEntry('D01_motion_generation'),
    page = await entry.load();
  let loads = 0;
  const live = [];
  let snapshot,
    playbackTime = 0;
  const runtime = createStudioRuntime(entry.studio, 1, {
    message(data) {
      if (data.type === 'loaded') loads++;
      else if (data.type === 'motion') live.push(data);
      else if (data.type === 'snapshot') snapshot = data.poses;
      else if (data.type === 'playback') playbackTime = data.time;
    },
    error(error) {
      notify({ error: error.message });
    },
  });
  const speech = createSpeechRuntime();
  let presets, agent;
  async function dialogueFor(example) {
    if (!example.speech) return;
    const saved = await presets.load(presetRow(example)).catch(() => null);
    const meta = saved?.metadata.speech;
    if (example.speechModel === minimaxModel) {
      const script = normalizeMinimax(example.speech);
      const snapshot = (lines) =>
        JSON.stringify(lines.map((line) => Object.entries(line).sort(([a], [b]) => a.localeCompare(b))));
      check(
        `speech:${example.id}`,
        meta?.model === minimaxModel &&
          meta.lines.every((line) => line.words.length) &&
          snapshot(speechScript(meta)) === snapshot(script),
      );
      return { meta, audio: saved.audio };
    }
    const lines = normalizeLines(example.speech);
    if (
      meta &&
      lines.length === meta.lines.length &&
      lines.every((line, index) =>
        Object.entries(line).every(
          ([key, value]) => JSON.stringify(meta.lines[index][key]) === JSON.stringify(value),
        ),
      )
    ) {
      return { meta, audio: saved.audio };
    }
    return speech.synthesize(example.speech);
  }
  const results = [],
    sessions = [],
    presetFiles = {};
  const pack = (action) => ({
    id: action.id,
    metadata: action.metadata,
    source: action.source,
    npz: action.npz,
    audio: action.audio,
  });
  function output() {
    return {
      passed: true,
      results,
      sessions,
      presetFiles,
      actions: state.actions.map((a) => ({
        metadata: a.metadata,
        source: a.source,
        npzBase64: a.npz.toBase64(),
        report: a.report,
      })),
    };
  }
  function check(name, passed, detail = null) {
    results.push({ name, passed, detail });
    notify({ name, passed });
    if (!passed) throw new Error(`${name}: ${JSON.stringify(detail)}`);
  }
  try {
    const { robot } = await runtime.ready;
    presets = createPresetLoader(entry.id, robot, runtime);
    const motions = await (await fetch(new URL('./motions.json', import.meta.url))).json();
    for (const example of page.examples) example.source = formatDirect(motions[example.id.slice(5)]);
    const compile = (source) => runtime.call('compile', { source });
    const python = (source) => runtime.call('python', { source, files: new Map(), changes: new Map() });
    const compose = (value) => runtime.call('music', value);
    state.actions = [];
    for (const example of page.examples) {
      const result = await compile(example.source);
      check(`demo:${example.id}`, result.report.passed, result.report.errors);
      check(`tracking:${example.id}`, result.report.checks.tracking === 'passed', result.report.warnings);
      const dialogue = await dialogueFor(example);
      const duration = result.report.metrics.duration;
      const music = example.music && (await compose({ ...example.music, duration }));
      if (music || example.effects)
        result.mix = await runtime.call('mix', {
          music,
          audio: dialogue?.audio,
          duration,
          effects: example.effects,
        });
      if (music) delete music.samples;
      if (prepare)
        presetFiles[example.id] = packPreset({
          source: example.source,
          ...result,
          music,
          speech: dialogue?.meta,
          audio: dialogue?.audio,
        }).toBase64();
      const action = commitMotion({
        name: example.name,
        source: example.source,
        result,
        music,
        speech: dialogue,
      });
      action.readonly = true;
    }
    for (const [name, code] of [
      ['syntax', 'def generate(:'],
      ['runtime', 'motion = missing_name'],
    ]) {
      const rejected = !(await python(code)).success;
      check(`diagnostic:python-${name}`, rejected);
    }
    const track = (angle) =>
      JSON.stringify({
        duration: 6,
        loop: false,
        tracks: {
          right_shoulder_roll_joint: [
            [0, -0.18],
            [3, angle],
            [6, -0.18],
          ],
        },
      });
    for (const [name, source, code] of [
      ['json', '{', 'direct_input'],
      ['shape', '{"duration":3,"loop":false,"tracks":{}}', 'direct_input'],
      ['limit', track(100), 'direct_input'],
      ['collision', track(1.5), 'collision'],
    ]) {
      const result = await compile(source);
      check(
        `diagnostic:${name}`,
        !result.report.passed && result.report.errors.some((e) => e.code === code),
        result.report,
      );
    }
    const touch = (angle, t) =>
      compile(
        JSON.stringify({
          duration: 1,
          loop: false,
          tracks: {
            right_shoulder_roll_joint: [
              [0, -0.18],
              [t, angle],
              [1, -0.18],
            ],
          },
        }),
      );
    const shallow = 0.018;
    const gentle = await touch(shallow, 0.5);
    check('contact:gentle', gentle.report.passed, gentle.report);
    const fast = await touch(shallow, 0.01);
    check(
      'contact:fast',
      fast.report.errors.some(
        (e) => e.code === 'collision' && e.distance >= e.limit && e.closing_speed > e.speed_limit,
      ),
      fast.report,
    );
    const deep = await touch(0.04, 0.5);
    check(
      'contact:deep',
      deep.report.errors.some(
        (e) => e.code === 'collision' && e.distance < e.limit && e.closing_speed <= e.speed_limit,
      ),
      deep.report,
    );
    const original = state.actions[0];
    for (const action of [original, state.actions.find((entry) => entry.audio)].filter(Boolean)) {
      const archive = await runtime.call('export', [pack(action)]);
      const imported = await runtime.call('import', archive);
      check(
        `package:json${action.audio ? '-speech' : ''}-roundtrip`,
        imported.length === 1 &&
          imported[0].source === action.source &&
          imported[0].report.passed &&
          imported[0].positions.every((q, i) => q === action.positions[i]) &&
          JSON.stringify(imported[0].metadata.speech) === JSON.stringify(action.metadata.speech) &&
          (action.audio
            ? imported[0].audio.length === action.audio.length &&
              imported[0].audio.every((sample, index) => sample === action.audio[index])
            : !imported[0].audio),
      );
    }
    const incomplete = await compile(
      JSON.stringify({
        duration: 1,
        loop: false,
        tracks: {
          head_pitch_joint: [
            [0, 0],
            [0.5, 0.1],
          ],
        },
      }),
    );
    check(
      'diagnostic:direct-incomplete-track',
      !incomplete.report.passed && incomplete.report.errors[0]?.path === 'tracks.head_pitch_joint',
    );
    const elbow = 'right_elbow_joint';
    const pulse = (angle) =>
      JSON.stringify({
        duration: 3,
        loop: false,
        tracks: {
          [elbow]: [
            [0, 0],
            [1.9, 0],
            [2.03, -angle],
            [2.2, 0],
            [3, 0],
          ],
        },
      });
    const quick = await compile(pulse(0.1737));
    const at = (result, frame) =>
      result.positions[frame * robot.joint_names.length + robot.joint_names.indexOf(elbow)];
    check(
      'direct:small-fast-turn',
      quick.report.passed && Math.abs(at(quick, 203) + 0.1737) < 1e-7,
      quick.report,
    );
    const detail = await compile(
      JSON.stringify({
        duration: 0.04,
        loop: true,
        tracks: {
          [elbow]: [
            [0, 0],
            [0.01, -0.12],
            [0.02, 0],
            [0.03, 0.12],
            [0.04, 0],
          ],
        },
      }),
    );
    check(
      'direct:fast-loop',
      detail.report.passed && [0, -0.12, 0, 0.12, 0].every((v, i) => Math.abs(at(detail, i) - v) < 1e-10),
      detail.report,
    );
    const seam = await compile(
      JSON.stringify({
        duration: 0.4,
        loop: true,
        tracks: {
          [elbow]: [
            [0, 0],
            [0.1, 0.1],
            [0.3, -0.1],
            [0.4, 0],
          ],
        },
      }),
    );
    check(
      'direct:moving-seam',
      seam.report.passed && at(seam, 1) > 0.009 && Math.abs(at(seam, 1) + at(seam, 39)) < 1e-10,
      seam.report,
    );
    const across = await compile(
      JSON.stringify({
        duration: 1,
        loop: true,
        tracks: {
          [elbow]: [
            [0, 0],
            [0.05, 0.8],
            [0.95, -0.8],
            [1, 0],
          ],
        },
      }),
    );
    check(
      'direct:keyframes-across-seam',
      across.report.passed &&
        Math.abs(at(across, 1) + at(across, 99)) < 1e-8 &&
        Math.abs(at(across, 5) - 0.8) < 1e-10 &&
        Math.abs(at(across, 95) + 0.8) < 1e-10,
      across.report,
    );
    const sweep = (angle, duration) =>
      compile(
        JSON.stringify({
          duration,
          loop: false,
          tracks: {
            right_shoulder_pitch_joint: [
              [0, 0],
              [duration, -angle],
            ],
          },
        }),
      );
    const flick = await sweep(Math.PI / 18, 0.04);
    check(
      'direct:small-fast-sweep',
      flick.report.passed && flick.report.metrics.max_speed > 5.99,
      flick.report,
    );
    const gradual = await sweep(Math.PI / 2, 1.5);
    check(
      'direct:large-slow-sweep',
      gradual.report.passed && gradual.report.metrics.max_speed > 1.57,
      gradual.report,
    );
    const abrupt = await sweep(Math.PI / 2, 0.4);
    const shoulder = robot.joint_names.indexOf('right_shoulder_pitch_joint');
    const width = robot.joint_names.length;
    check(
      'direct:large-fast-interpolation',
      abrupt.report.passed &&
        abrupt.positions.length === 41 * width &&
        Array.from({ length: 41 }, (_, i) => i).every((i) => {
          const u = i / 40;
          const expected = (-Math.PI / 2) * u * u * (3 - 2 * u);
          return Math.abs(abrupt.positions[i * width + shoulder] - expected) < 1e-10;
        }),
      abrupt.report,
    );
    const near = await sweep(Math.PI / 2 + 0.001, 0.4);
    check(
      'direct:interpolation-continuous',
      near.report.passed && Math.abs(near.report.metrics.max_speed - abrupt.report.metrics.max_speed) < 0.02,
      near.report,
    );
    const handDetail = await compile(
      JSON.stringify({
        duration: 0.04,
        loop: true,
        tracks: {
          right_wrist_yaw_joint: [
            [0, 0],
            [0.01, -0.12],
            [0.02, 0],
            [0.03, 0.12],
            [0.04, 0],
          ],
        },
      }),
    );
    check(
      'direct:wrist-detail',
      handDetail.report.passed && handDetail.report.metrics.max_speed > 11.99,
      handDetail.report,
    );
    runtime.send('reset', { motionEpoch: 1 });
    runtime.send('play', { track: 'detail', positions: detail.positions, loop: false, time: 0 });
    for (let i = 0; i < 100 && live.length < 7; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    runtime.send('motion-disconnect');
    runtime.send('reset', { motionEpoch: 0 });
    const lead = createPoseTransition(
      robot.home,
      detail.positions.slice(0, robot.joint_names.length),
      robot.joint_names,
    );
    const start = live.findIndex((frame) => frame.playing) - 1 + Math.ceil((lead?.duration || 0) * 100);
    check(
      'real:direct-samples',
      [0, -0.12, 0, 0.12, 0].every(
        (v, i) => Math.abs(live[start + i]?.positions[robot.joint_names.indexOf(elbow)] - v) < 1e-9,
      ),
      {
        start,
        lead: lead?.duration,
        live: live.map((frame) => [frame.playing, frame.positions[robot.joint_names.indexOf(elbow)]]),
      },
    );
    const tampered = original.source.replace('duration', 'invalid_duration');
    const altered = await runtime.call('export', [{ ...pack(original), source: tampered }]);
    let mismatchRejected = false;
    try {
      await runtime.call('import', altered);
    } catch {
      mismatchRejected = true;
    }
    check('package:source-mismatch-rejected', mismatchRejected);
    const editable = commitMotion({ name: '手动副本', source: original.source, result: original });
    const revision = commitMotion({
      name: editable.metadata.name,
      source: editable.source,
      result: editable,
      actionId: editable.id,
      version: 4,
    });
    check('delivery:explicit-version', revision.metadata.version === 4);
    const beforeLoads = loads;
    const hanging = python('while True:\n    pass').then(
      () => false,
      (error) => error.name === 'AbortError',
    );
    setTimeout(() => runtime.cancel(), 120);
    check('cancel:reject-pending', await hanging);
    for (let i = 0; i < 200 && loads === beforeLoads; i++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    check('cancel:worker-recovered', loads > beforeLoads);
    check('cancel:compile-after-recovery', (await compile(original.source)).report.passed);
    agent = await evaluationAgent(entry.id, robot, runtime, speech);
    const { call } = agent;
    const path = 'draft.json';
    const write = (source) => call('write_file', { path, source });
    const send = (name, options) => call('deliver_motion', { path, name, version: 1, ...options });
    await write(track(1.5));
    const feedback = await send('避碰测试');
    check(
      'agent:collision-feedback',
      feedback.errors.some(
        (e) =>
          e.code === 'collision' && e.stage === 'reference' && e.first && e.second && Number.isFinite(e.time),
      ),
    );
    await write(track(-0.3));
    check('agent:collision-repair', !!(await send('避碰测试')).card);
    const nod = {
      duration: 3,
      loop: false,
      tracks: {
        head_pitch_joint: [
          [0, 0],
          [0.5, -0.03],
          [1.15, 0.14],
          [1.35, 0.14],
          [2.1, -0.02],
          [2.65, 0],
          [3, 0],
        ],
        head_yaw_joint: [
          [0, 0],
          [1.5, -0.04],
          [3, 0],
        ],
      },
    };
    await write(JSON.stringify(nod));
    const { card } = await send('直写测试');
    const item = (await call('list_motions', {})).motions.find((a) => a.id === card.id);
    check('agent:direct-create', item.name === '直写测试' && item.version === 1);
    const content = await call('read_file', { path: item.path });
    check('agent:direct-read', JSON.stringify(JSON.parse(content).tracks) === JSON.stringify(nod.tracks));
    nod.tracks.head_pitch_joint.splice(2, 2, [1.12, 0.11], [1.38, 0.11]);
    await write(JSON.stringify(nod));
    const revised = (await send(item.name, { id: item.id, version: 2 })).card;
    check(
      'agent:direct-update',
      revised.version === 2 && (await call('read_file', { path: item.path })) === JSON.stringify(nod),
    );
    const times = [0, 0.72, 1.5, 2.1, 3];
    await write(
      JSON.stringify({
        duration: 3,
        loop: false,
        tracks: {
          right_shoulder_pitch_joint: [
            [0, 0],
            [0.72, 0.06],
            [2.1, -0.25],
            [3, -0.25],
          ],
          right_elbow_joint: [
            [0, 0],
            [0.83, 0.035],
            [2.35, -0.1],
            [3, -0.1],
          ],
        },
      }),
    );
    const sample = await call('measure_pose', { times, path });
    const heights = sample.poses.map((pose) => pose.hands.right.palm[2]);
    check(
      'agent:anticipation-and-follow-through',
      heights[1] < heights[0] && heights[2] > heights[1] && heights[4] > heights[3],
      heights,
    );
    const pose = await call('measure_pose', {
      poses: [{ right_shoulder_pitch_joint: -0.25, right_elbow_joint: -0.1 }],
    });
    check('agent:pose-endpoint', Math.abs(heights[4] - pose.poses[0].hands.right.palm[2]) < 0.001);
    const saved = await call('measure_pose', { times, path: revised.path });
    check(
      'agent:sample-existing',
      saved.poses.every((pose) => pose.hands.right.palm[2] === heights[0]),
    );
    check(
      'agent:sample-range',
      await call('measure_pose', { times: [3.01], path }).then(
        () => false,
        () => true,
      ),
    );
    const scripts = [
      "import json\nmotion = dict(duration=3, loop=False, tracks={'head_pitch_joint': [[0,0],[1.5,.08],[3,0]]})",
      "motion['tracks']['head_pitch_joint'][1][1] *= .5\njson.dump(motion, open('draft.json', 'w'))",
      "music = json.load(open('work/music.json'))\nassert music['tracks'] == ['keys'] and abs(music['events'][1][0] - 1.2) < .001",
    ];
    await call('write_file', {
      path: 'song.music.js',
      source:
        'export default song({ bpm: 100, bars: 1 }, { keys: note("c4 ~ e4 g4").sound("keys").gain(.5) });',
    });
    const { music_id } = await call('compose_music', { path: 'song.music.js' });
    const paths = [];
    for (const [i, source] of scripts.entries()) {
      const path = 'step-' + i + '.py';
      await call('write_file', { path, source });
      const result = await call('run_file', { path });
      check('agent:python-' + i, result.success, result.output);
      paths.push(path);
    }
    const mixed = await send('合成测试', { music_id, scripts: paths });
    const action = state.actions[0];
    check(
      'agent:python-json-delivery',
      mixed.card && JSON.parse(action.source).tracks.head_pitch_joint[1][1] === 0.04,
    );
    const timing = await call('read_file', { path: 'actions/' + action.id + '/music.json' });
    check('agent:draft-music-context', JSON.parse(timing).tracks[0] === 'keys');
    const [restored] = await runtime.call('import', await runtime.call('export', [pack(action)]));
    const mix = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(restored.mix.slice().buffer);
    check(
      'package:walzer-roundtrip',
      action.sound.type === 'audio/flac' &&
        !action.music.samples &&
        restored.music.timeline.events.length === 3 &&
        restored.metadata.scripts.length === 3 &&
        mix.numberOfChannels === 2 &&
        mix.duration === 3 &&
        mix.getChannelData(0).some((value) => Math.abs(value) > 0.01),
    );
    if (config) {
      const session = { messages: [], events: [] };
      sessions.push(session);
      const prompts = [
        '生成一个 8 秒的自然迎宾动作：右手向前抬起，挥手两次，并轻轻点一次头，最后自然收回。命名「迎宾招手」。',
        '更新刚才的「迎宾招手」为 10 秒，挥手幅度减小至三分之二并减慢，取消点头。替换同一动作。',
        '另建一个 6 秒的「礼貌鞠躬」动作，双臂安静保持，躯干缓慢前倾并略微低头，停顿后自然回正。',
      ];
      for (const [i, prompt] of prompts.entries()) {
        session.messages.push({ role: 'user', content: prompt });
        const abort = new AbortController(),
          timer = setTimeout(() => {
            abort.abort();
            runtime.cancel();
          }, 240000);
        try {
          const result = await agent.run({
            config,
            session,
            signal: abort.signal,
            event(event) {
              if (event.type !== 'text') {
                session.events.push(event);
                notify({ turn: i + 1, type: event.type, name: event.name, state: event.state });
              }
            },
          });
          check(`agent:turn-${i + 1}`, result.delivered);
        } finally {
          clearTimeout(timer);
        }
      }
      const wave = state.actions.find((a) => a.metadata.name === '迎宾招手'),
        bow = state.actions.find((a) => a.metadata.name === '礼貌鞠躬');
      check('agent:updates-original', wave?.metadata.version === 2 && wave.report.metrics.duration === 10);
      check('agent:creates-independent-motion', bow?.metadata.version === 1 && bow.report.passed);
      const head = robot.joint_names.indexOf('head_pitch_joint');
      check(
        'agent:removed-nod',
        wave.positions.every(
          (q, i) => i % robot.joint_names.length !== head || Math.abs(q - robot.home[head]) < 1e-8,
        ),
      );
      for (const side of ['right', 'left']) {
        const name = side === 'left' ? '左手协同开合' : '右手协同开合';
        const handSession = {
          messages: [
            {
              role: 'user',
              content: `新建一个 4 秒的「${name}」。身体和另一只手保持不动。${side === 'left' ? '左' : '右'}手从自然张开开始，第 1–2 秒同时做轻微拇指收拢、食指弯曲和中指弯曲，停一下，再慢慢伸展回原位。各指留出间距。`,
            },
          ],
          events: [],
        };
        sessions.push(handSession);
        const abort = new AbortController(),
          timer = setTimeout(() => {
            abort.abort();
            runtime.cancel();
          }, 240000);
        try {
          const result = await agent.run({
            config,
            session: handSession,
            signal: abort.signal,
            event(event) {
              if (event.type !== 'text') {
                handSession.events.push(event);
                notify({ side, type: event.type, name: event.name, state: event.state });
              }
            },
          });
          const action = state.actions.find((a) => a.metadata.name === name);
          check(`agent:hand-${side}-delivery`, result.delivered && action?.report.passed);
          const group = new Set(robot.groups[`${side}_hand`]),
            width = robot.joint_names.length;
          const digits = ['thumb', 'index', 'middle'].map((finger) =>
            robot.hands[side].fingers[finger].joints.map(({ column }) => column),
          );
          const unchanged = action.positions.every(
            (q, i) => group.has(i % width) || Math.abs(q - robot.home[i % width]) < 1e-8,
          );
          const simultaneous = Array.from({ length: action.positions.length / width }, (_, frame) =>
            digits.every((columns) =>
              columns.some(
                (column) => Math.abs(action.positions[frame * width + column] - robot.home[column]) > 0.05,
              ),
            ),
          ).some(Boolean);
          check(
            `agent:hand-${side}-motion`,
            unchanged && simultaneous && action.report.metrics.duration === 4,
            { unchanged, simultaneous, duration: action.report.metrics.duration },
          );
          const initial = snapshot;
          runtime.send('play', { track: action.id, positions: action.positions, loop: false, time: 0 });
          for (let i = 0; i < 150 && playbackTime < 1.7; i++)
            await new Promise((resolve) => setTimeout(resolve, 100));
          check(
            `agent:hand-${side}-playback`,
            playbackTime >= 1.7 && snapshot.some((value, i) => Math.abs(value - initial[i]) > 0.001),
            { playbackTime },
          );
          runtime.send('reset');
        } finally {
          clearTimeout(timer);
        }
      }
    }
    return output();
  } catch (error) {
    return {
      passed: false,
      error: config?.apiKey ? error.message.replaceAll(config.apiKey, '[key]') : error.message,
      results,
      sessions,
    };
  } finally {
    agent?.dispose();
    speech.dispose();
    presets?.dispose();
    runtime.dispose();
  }
}
