import { msg } from '../../../locales/index.js';
import minimaxGuide from './minimax-guide.md?raw';
import { synthesizeMinimax } from './minimax.js';
import { minimaxLines } from './minimax-spec.js';
import speechGuide from './speech-guide.md?raw';
import { speechTiming, styles, voices } from './speech-data.js';
import { musicBrief } from './music-variety.js';
import musicGuide from '../walzer/guide.md?raw';
import { randomUUID } from '../../../authoring/uuid.js';
import { analyzeVideo, inspectVideo, prepareInput } from './references.js';
import { completion } from '../../../authoring/api.js';
import { countDirectRows, formatDirect, patchDirectTracks, readDirectTrack } from './direct.js';

const arrangements = import.meta.glob('../walzer/{dahoam-fable,melange-astra,kanal-neon}.music.js', { query: '?raw', import: 'default', eager: true });
const tool = (name, description, properties, required = Object.keys(properties)) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } });
const string = { type: 'string' };
const speechField = { type: 'string', description: msg.harness.speechId };
const number = { type: 'number' };
const speechTool = tool('synthesize_speech', msg.harness.speech, {
  lines: { type: 'array', minItems: 1, maxItems: 16, items: {
    type: 'object', additionalProperties: false, required: ['text', 'start'],
    properties: {
      text: string, start: number, voice: { enum: Object.keys(voices) },
      style: { anyOf: [{ enum: styles }, { type: 'object', properties: Object.fromEntries(styles.map((name) => [name, number])), additionalProperties: false }] },
      speed: number, pitch: number, pitchRange: number, breathiness: number, tilt: number, whisper: number,
    },
  } },
});
const deliveryFields = { name: string, action_id: string, base_version: { type: 'integer' } };
const trackWindow = { joint: string, start: { type: 'number' }, end: { type: 'number' } };
const samples = { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } };
const edits = { type: 'array', minItems: 1, items: { type: 'object', properties: { ...trackWindow, samples }, required: [...Object.keys(trackWindow), 'samples'], additionalProperties: false } };
const motionPath = id => `/actions/${id}/motion.json`;
const motionFields = {
  duration: { type: 'number', description: msg.harness.duration }, loop: { type: 'boolean' },
  tracks: { type: 'object', description: msg.harness.tracks, additionalProperties: samples },
};
const tools = [
  tool('deliver_motion', msg.harness.deliver, { ...deliveryFields, ...motionFields, edits, speech_id: speechField, music_id: { type: 'string', description: msg.harness.musicId } }, Object.keys(deliveryFields)),
  tool('compose_music', msg.harness.music, { source: string, intensity: { type: 'number', minimum: 0, maximum: 1 } }, ['source']),
  tool('list_files', msg.harness.list, {}),
  tool('read_file', msg.harness.read, { path: string }),
  tool('measure_pose', msg.harness.pose, {
    poses: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', additionalProperties: number } },
    times: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'number', minimum: 0, maximum: 120 } },
    input_path: string,
  }, []),
  tool('write_motion', msg.harness.write, motionFields),
  tool('read_track', msg.harness.readTrack, { ...trackWindow, input_path: string }, Object.keys(trackWindow)),
  tool('edit_tracks', msg.harness.editTrack, { input_path: string, edits }, ['edits']),
  tool('run_python', msg.harness.run, { code: string, input_path: string }, ['code']),
];
const videoTools = [
  tool('inspect_video', msg.harness.frames, { video_id: string, start: number, end: number, count: { type: 'integer', minimum: 1, maximum: 16 } }, ['video_id']),
  tool('analyze_video', msg.harness.analyze, { video_id: string, mirrored: { type: 'boolean' } }, ['video_id']),
];

export function createHarness({ robot, skills, robotGuide, examples, actions, loadPreset, measure, compile, transform, compose, synthesize, deliver }) {
  function files(guide, clips) {
    const result = new Map([['/skills/motion.md', skills], ['/robot.md', robotGuide], ['/robot.json', robot], ['/hands.json', robot.hands], ['/skills/speech.md', guide]]);
    result.set('/skills/walzer.md', musicGuide);
    for (const [path, code] of Object.entries(arrangements)) result.set(path.slice(2), code);
    const { joint_names } = robot;
    const byId = new Map(clips.map(action => [action.id, action]));
    for (const example of examples) {
      result.set(`/examples/${example.id}.json`, example.source ?? byId.get(example.id)?.source);
      if (example.music) result.set(`/examples/${example.id}.music.js`, example.music.source);
      if (example.scripts) result.set(`/examples/${example.id}.py`, example.scripts.join('\n'));
      if (example.speech) result.set(`/examples/${example.id}.speech.json`, example.speech);
    }
    for (const action of clips) {
      result.set(motionPath(action.id), action.source);
      result.set(`/actions/${action.id}/motion.npz`, action.positions && { fields: { joint_pos: [action.positions.length / joint_names.length, joint_names.length], joint_names, fps: 100 }, loop: action.loop, validation: action.report });
      result.set(`/actions/${action.id}/metadata.json`, action.metadata);
      if (action.music || action.example?.music) result.set(`/actions/${action.id}/music.json`, action.music?.timeline);
      if (action.metadata.speech || action.example?.speech) result.set(`/actions/${action.id}/speech.json`, action.metadata.speech && speechTiming(action.metadata.speech));
    }
    return result;
  }
  return {
    async run({ config, speechKey = '', session, author, input, signal, event }) {
      const videos = session.videos ??= new Map();
      let soundtrack, spoken, baseAction;
      const scripts = [];
      const dialogue = new Map(), images = [];
      let delivered = false, toolCount = 0, draft, reference = null;
      if (input) {
        const content = await prepareInput(config, input.text, input.attachments, signal, (name, result) => {
          event({ type: 'tool', name, result, id: randomUUID(), state: 'done' });
        });
        signal.throwIfAborted();
        for (const media of input.attachments) if (media.file.type.startsWith('video/')) videos.set(media.id, media);
        session.messages.push({ role: 'user', content });
      }
      const advanced = !!speechKey.trim();
      const speech = advanced ? tool('synthesize_speech', msg.harness.minimaxSpeech, { lines: minimaxLines }) : speechTool;
      const available = [...tools, speech, ...(videos.size ? videoTools : [])];
      const joints = robot.joint_names.map((name, i) => [name, robot.lower[i], robot.home[i], robot.upper[i]]);
      const system = msg.harness.system(advanced ? msg.harness.minimaxHint : msg.harness.speechHint, skills, robotGuide, JSON.stringify(joints)) + '\n' + musicBrief();
      function list(clips) {
        const result = files(advanced ? minimaxGuide : speechGuide, clips);
        if (soundtrack) {
          result.set('/work/song.music.js', soundtrack.music.meta.source);
          result.set('/work/music.json', soundtrack.music.timeline);
        }
        if (spoken) result.set('/work/speech.json', spoken);
        if (draft) result.set('/work/motion.json', draft);
        return result;
      }
      function read(path) {
        const value = list(actions()).get(path);
        if (value === undefined) throw new Error(msg.harness.missing(path));
        return typeof value === 'string' && path.endsWith('.json') ? JSON.parse(value) : value;
      }
      function load(path) {
        if (path) return read(path);
        if (!draft) throw new Error(msg.harness.noDraft);
        return draft;
      }
      function sourceAction(path) {
        if (!path || path === '/work/motion.json') return baseAction;
        return actions().find(action => path === motionPath(action.id) || path === `/examples/${action.id}.json`);
      }
      function write({ duration, loop, tracks }, source) {
        const next = { duration, loop, tracks };
        if (!tracks || !Number.isFinite(duration) || typeof loop !== 'boolean') throw new Error(msg.direct.draft);
        if (JSON.stringify(next).length > 512000) throw new Error(msg.harness.directSize);
        draft = next;
        baseAction = source;
        return { duration, loop, joints: Object.keys(tracks), path: '/work/motion.json' };
      }
      // A sampled draft can be delivered unchanged without running the simulation twice.
      let preview;
      async function compileMotion(source) {
        if (preview?.source === source) return preview.result;
        const result = await compile(source);
        signal.throwIfAborted();
        preview = { source, result };
        return result;
      }
      async function measureMotion({ poses, times, input_path }) {
        if (poses !== undefined && times === undefined && input_path === undefined) return { poses: await measure(poses) };
        if (poses !== undefined || !Array.isArray(times) || !times.length || times.length > 8) throw new Error(msg.harness.pose);
        const saved = input_path && input_path !== '/work/motion.json' && sourceAction(input_path);
        const motion = saved ? null : load(input_path);
        const duration = saved ? saved.report.metrics.duration : motion?.duration;
        if (!Number.isFinite(duration) || (!saved && !motion.tracks)) throw new Error(msg.direct.draft);
        if (times.some(t => !Number.isFinite(t) || t < 0 || t > duration || Math.abs(t * 100 - Math.round(t * 100)) > 1e-7)) throw new Error(msg.direct.range);
        const { positions, report } = saved || await compileMotion(formatDirect(motion));
        if (!report.passed) return report;
        const names = robot.joint_names;
        const frames = times.map(t => {
          const offset = Math.round(t * 100) * names.length;
          return Object.fromEntries(names.map((joint, i) => [joint, positions[offset + i]]));
        });
        return { times, poses: await measure(frames) };
      }
      function speechFor(id) {
        if (id === undefined) return undefined;
        if (id === '') return null;
        const match = dialogue.get(id);
        if (!match) throw new Error(msg.harness.invalidId);
        return match;
      }
      async function execute(name, args) {
        signal.throwIfAborted();
        if (delivered) throw new Error(msg.harness.delivered);
        const path = name === 'read_file' ? args.path : args.input_path;
        if (path && loadPreset) {
          const preset = actions().find(a => a.example && !a.positions &&
            (path === `/examples/${a.id}.json` || path.startsWith(`/actions/${a.id}/`)));
          if (preset) await loadPreset(preset);
          signal.throwIfAborted();
        }
        if (name === 'list_files') {
          const clips = actions();
          return { files: [...list(clips).keys()], videos: [...videos.keys()], actions: clips.map(({ id, metadata, readonly }) => ({ id, name: metadata.name, version: metadata.version, readonly: !!readonly, motion_path: motionPath(id) })) };
        }
        if (name === 'inspect_video' || name === 'analyze_video') {
          const media = videos.get(args.video_id);
          if (!media) throw new Error(msg.harness.missing(args.video_id));
          if (name === 'inspect_video') {
            const { parts, frames } = await inspectVideo(media, signal, args);
            images.push(...parts);
            return { video_id: media.id, frames };
          }
          reference = await analyzeVideo(media.file, !!args.mirrored, signal);
          const { times, joint_pos, ...info } = reference;
          const stride = Math.ceil(times.length / 12);
          return { ...info, units: 's, rad', samples: times.flatMap((time, i) => i % stride === 0 || i === times.length - 1 ? [[time, joint_pos[i]]] : []) };
        }
        if (name === 'compose_music') {
          const music = await compose(args);
          signal.throwIfAborted();
          const music_id = randomUUID();
          soundtrack = { music_id, music };
          const { events, ...timing } = music.timeline;
          return { music_id, ...timing, ...music.levels, notes: events.length, counts: timing.tracks.map((_, i) => events.filter(e => e[2] === i).length),
            onsets: events.slice(0, 96).map(row => row.map(v => typeof v === 'number' ? +v.toFixed(4) : v)), path: '/work/music.json' };
        }
        if (name === 'synthesize_speech') {
          const result = advanced
            ? await synthesizeMinimax(args.lines, speechKey, signal)
            : await synthesize(args.lines, signal);
          signal.throwIfAborted();
          const speech_id = randomUUID();
          dialogue.set(speech_id, result);
          spoken = speechTiming(result.meta);
          return { speech_id, ...spoken };
        }
        if (name === 'read_file') return { path: args.path, content: read(args.path) };
        if (name === 'measure_pose') return measureMotion(args);
        if (name === 'read_track') return readDirectTrack(load(args.input_path), args);
        if (name === 'write_motion') return write(args);
        if (name === 'edit_tracks') return write(patchDirectTracks(load(args.input_path), args.edits, robot.joint_names), sourceAction(args.input_path));
        if (name === 'run_python') {
          if (typeof args.code !== 'string' || args.code.length > 100000) throw new Error(msg.harness.pythonSize);
          const motion = args.input_path ? load(args.input_path) : draft ?? {};
          const base = sourceAction(args.input_path);
          const music = (soundtrack?.music ?? base?.music)?.timeline;
          const speech = spoken ?? (base?.metadata.speech && speechTiming(base.metadata.speech));
          const { source, output } = await transform({ code: args.code, motion, reference, music, speech });
          signal.throwIfAborted();
          const info = write(JSON.parse(source), base);
          scripts.push(args.code);
          return { ...info, output };
        }
        if (name === 'deliver_motion') {
          const previous = actions().find(a => a.id === args.action_id);
          const full = Object.keys(motionFields).some(key => args[key] !== undefined);
          if (args.edits !== undefined) {
            if (full) throw new Error(msg.direct.mixedEdit);
            if (!previous || previous.readonly || previous.metadata.version !== args.base_version) throw new Error(msg.studio.invalidTarget);
            write(patchDirectTracks(load(motionPath(previous.id)), args.edits, robot.joint_names), previous);
          } else if (full) write(args);
          const source = formatDirect(load());
          if (args.music_id && args.music_id !== soundtrack?.music_id) throw new Error(msg.harness.musicId);
          const music = args.music_id === '' ? null : args.music_id ? soundtrack.music : undefined;
          const speech = speechFor(args.speech_id);
          const result = await compileMotion(source);
          if (!result.report.passed) return result.report;
          const action = await deliver({ source, result, scripts, name: args.name, actionId: args.action_id, baseVersion: args.base_version, speech, music }, signal);
          delivered = true;
          const summary = { id: action.id, name: action.metadata.name, version: action.metadata.version, duration: action.report.metrics.duration, motion_path: motionPath(action.id), file: 'motion.npz' };
          event({ type: 'delivery', ...summary });
          return summary;
        }
        throw new Error(msg.harness.unknownTool(name));
      }
      try {
        if (author) {
          await author((name, args) => {
            if (++toolCount > 24) throw new Error(msg.harness.callLimit);
            return execute(name, args);
          });
          return { delivered };
        }
        while (toolCount < 24) {
          signal.throwIfAborted();
          let text = '';
          const writes = new Map();
          const directWrite = (call, index) => {
            if (!['write_motion', 'edit_tracks', 'deliver_motion'].includes(call.function?.name)) return;
            let progress = writes.get(index);
            if (!progress) {
              progress = { id: randomUUID(), offset: 0, rows: 0, displayed: -1 };
              writes.set(index, progress);
            }
            const rows = countDirectRows(call.function.arguments ?? '', progress);
            if (rows && rows !== progress.displayed) {
              progress.displayed = rows;
              event({ type: 'tool', name: 'write_frames', id: progress.id, state: 'running', rows });
            }
          };
          let assistant;
          try {
            assistant = await completion(config, [{ role: 'system', content: system }, ...session.messages], available, signal, (delta) => { text += delta; event({ type: 'text', text }); }, directWrite);
            signal.throwIfAborted();
          } catch (error) {
            for (const { id, rows } of writes.values()) if (rows) event({ type: 'tool', name: 'write_frames', id, rows, state: 'error' });
            throw error;
          }
          session.messages.push(assistant);
          event({ type: 'assistant', text: assistant.content || '' });
          if (!assistant.tool_calls?.length) return { delivered };
          for (const [index, call] of assistant.tool_calls.entries()) {
            let result, args;
            try { args = JSON.parse(call.function.arguments || '{}'); }
            catch { result = { error: msg.harness.invalidJson }; }
            const write = writes.get(index);
            if (write?.rows) event({ type: 'tool', name: 'write_frames', id: write.id, rows: write.rows, state: result ? 'error' : 'done' });
            event({ type: 'tool', id: call.id, name: call.function.name, state: 'running' });
            try {
              if (++toolCount > 24) throw new Error(msg.harness.callLimit);
              if (!result) result = delivered ? { error: msg.harness.delivered } : await execute(call.function.name, args);
            } catch (error) { result = { error: error.message, ...(error.output ? { output: error.output } : {}) }; }
            if (result.metrics?.per_joint) {
              const { per_joint, ...metrics } = result.metrics;
              result.metrics = metrics;
            }
            session.messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
            event({ type: 'tool', id: call.id, name: call.function.name, ...(call.function.name === 'run_python' && args?.code ? { source: args.code } : {}), state: result.error || result.passed === false ? 'error' : 'done', delivered: !!result.id, result });
          }
          if (images.length) session.messages.push({ role: 'user', content: images.splice(0) });
          if (delivered) return { delivered };
          signal.throwIfAborted();
        }
        throw new Error(msg.harness.limitReached);
      } finally { dialogue.clear(); }
    },
  };
}
