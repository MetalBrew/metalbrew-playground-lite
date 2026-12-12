import { msg } from '../language.js';
import speechGuide from './speech-guide.md?raw';
import { checkSpeech, speechTiming, styles, voices } from './speech-data.js';
import { randomUUID } from '../uuid.js';
import { completion } from './api.js';
import { countDirectRows, formatDirect, patchDirectTracks, readDirectTrack } from './direct.js';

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
const sourceFile = (mode) => mode === 'direct' ? 'motion.json' : 'motion.py';
const commonTools = [
  tool('list_files', msg.harness.list, {}),
  tool('read_file', msg.harness.read, { path: string }),
  tool('measure_pose', msg.harness.pose, {
    poses: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', additionalProperties: { type: 'number' } } },
  }),
];
const scriptTools = [
  tool('write_file', msg.harness.write, { path: string, content: string }),
  tool('copy_file', msg.harness.copy, { source: string, destination: string }),
  tool('run_python', msg.harness.run, { path: string }),
  tool('deliver_motion', msg.harness.deliver, { path: string, ...deliveryFields }),
];
const directTools = [
  tool('deliver_direct_motion', msg.harness.direct, {
    ...deliveryFields, duration: { type: 'number', description: msg.harness.duration }, loop: { type: 'boolean' },
    tracks: { type: 'object', description: msg.harness.tracks, additionalProperties: samples },
  }),
  tool('read_direct_track', msg.harness.readTrack, {
    ...trackWindow, action_id: string,
  }, Object.keys(trackWindow)),
  tool('edit_direct_motion', msg.harness.editTrack, {
    draft_version: { type: 'integer' }, action_id: string, base_version: { type: 'integer' },
    edits: { type: 'array', minItems: 1, items: { type: 'object', properties: { ...trackWindow, samples }, required: [...Object.keys(trackWindow), 'samples'], additionalProperties: false } },
  }, ['draft_version', 'edits']),
];

function handSummary({ hands, home, lower, upper }) {
  return Object.entries(hands).flatMap(([side, { fingers }]) => Object.values(fingers).map(({ label, joints, segment_lengths }) => (
    msg.harness.distances(side, label, segment_lengths.map((length) => (length * 1000).toFixed(1)).join(' / ')) +
    joints.map(({ name, column }) => `${name} [${lower[column]}, ${home[column]}, ${upper[column]}]`).join(' / ')
  ))).join('\n');
}

export function createHarness({ robot, skills, robotGuide, examples, actions, measure, compile, synthesize, deliver }) {
  const currentRobot = () => typeof robot === 'function' ? robot() : robot;
  function files(work, robot, mode, dialogueEnabled) {
    const result = new Map([[`/skills/${mode}.md`, skills[mode]], ['/robot.md', robotGuide], ['/robot.json', robot], ['/hands.json', robot.hands]]);
    if (dialogueEnabled) result.set('/skills/speech.md', speechGuide);
    for (const example of examples) {
      result.set(`/examples/${example.id}.${example.mode === 'direct' ? 'json' : 'py'}`, example.source);
      if (example.speech) result.set(`/examples/${example.id}.speech.json`, example.speech);
    }
    for (const action of actions()) {
      result.set(`/actions/${action.id}/${sourceFile(action.metadata.mode)}`, action.source);
      const { joint_names } = robot;
      result.set(`/actions/${action.id}/motion.npz`, JSON.stringify({ fields: { joint_pos: [action.positions.length / joint_names.length, joint_names.length], joint_names, fps: 100 }, loop: action.loop, validation: action.report }));
      result.set(`/actions/${action.id}/metadata.json`, JSON.stringify(action.metadata));
      if (action.metadata.speech) result.set(`/actions/${action.id}/speech.json`, speechTiming(action.metadata.speech));
    }
    for (const [path, content] of work) result.set(path, content);
    return result;
  }
  return {
    async run({ config, session, author, mode = 'script', speech = true, signal, event }) {
      const robot = currentRobot();
      const dialogueEnabled = speech && !!synthesize;
      const tools = [...commonTools, ...(mode === 'direct' ? directTools : scriptTools)].map((entry) => {
        const { function: definition } = entry;
        if (!dialogueEnabled || !['deliver_motion', 'deliver_direct_motion', 'edit_direct_motion', 'run_python'].includes(definition.name)) return entry;
        return { ...entry, function: { ...definition, parameters: { ...definition.parameters, properties: { ...definition.parameters.properties, speech_id: speechField } } } };
      });
      if (dialogueEnabled) tools.push(speechTool);
      const available = new Set(tools.map((entry) => entry.function.name));
      const handColumns = new Set([...robot.groups.left_hand, ...robot.groups.right_hand]);
      const body = robot.joint_names.flatMap((name, i) => handColumns.has(i) ? [] : [[name, robot.lower[i], robot.home[i], robot.upper[i]]]);
      const guidance = mode === 'direct'
        ? msg.harness.directMode
        : msg.harness.scriptMode;
      const system = msg.harness.system(guidance, dialogueEnabled ? speechGuide : msg.harness.noSpeech, skills[mode], robotGuide, JSON.stringify(body), handSummary(robot));
      const work = new Map(), verified = new Map(), dialogue = new Map();
      let delivered = false, toolCount = 0, directDraft, draftVersion = 0;
      const writable = (path) => { if (!/^\/work\/[a-zA-Z0-9_-]+\.py$/.test(path)) throw new Error(msg.harness.writable); };
      const list = () => files(work, robot, mode, dialogueEnabled);
      const read = (path) => { const value = list().get(path); if (value === undefined) throw new Error(msg.harness.missing(path)); return typeof value === 'string' ? value : JSON.stringify(value, null, 2); };
      const directAction = (id) => {
        const action = actions().find((entry) => entry.id === id && entry.metadata.mode === 'direct');
        if (!action) throw new Error(msg.harness.noDirect);
        return action;
      };
      function speechFor(id) {
        if (id === undefined) return undefined;
        if (!dialogueEnabled) throw new Error(msg.harness.disabled);
        if (id === '') return null;
        const match = dialogue.get(id);
        if (!match) throw new Error(msg.harness.invalidId);
        return match;
      }
      function commit(checked, { name, action_id: actionId, base_version: baseVersion, speech_id }) {
        const action = deliver({ ...checked, name, actionId, baseVersion, speech: speechFor(speech_id) });
        delivered = true;
        const result = { id: action.id, name: action.metadata.name, mode: action.metadata.mode, version: action.metadata.version, duration: action.report.metrics.duration, ...(action.report.warnings.length ? { warnings: action.report.warnings } : {}) };
        event({ type: 'delivery', ...result });
        return result;
      }
      async function validateDirect(draft) {
        const source = formatDirect(draft);
        if (source.length > 512000) throw new Error(msg.harness.directSize);
        const result = await compile(source, 'direct');
        signal.throwIfAborted();
        if (result.report.passed) {
          try { return commit({ source, result }, draft); }
          catch (error) {
            if (error.code !== 'speech_duration') throw error;
            directDraft = draft;
            return { ...result.report, passed: false, errors: [{ code: error.code, message: error.message, end: error.end, duration: error.duration }], draft_version: ++draftVersion };
          }
        }
        directDraft = draft;
        return { ...result.report, draft_version: ++draftVersion };
      }
      async function execute(name, args) {
        signal.throwIfAborted();
        if (!available.has(name)) throw new Error(msg.harness.unavailable(name));
        if (name === 'list_files') return { files: [...list().keys()], actions: actions().map((a) => ({ id: a.id, name: a.metadata.name, version: a.metadata.version, readonly: !!a.readonly, mode: a.metadata.mode })) };
        if (name === 'synthesize_speech') {
          const result = await synthesize(args.lines, signal);
          signal.throwIfAborted();
          const speech_id = randomUUID();
          dialogue.set(speech_id, result);
          return { speech_id, ...speechTiming(result.meta) };
        }
        if (name === 'read_file') return { path: args.path, content: read(args.path) };
        if (name === 'measure_pose') return { poses: await measure(args.poses) };
        if (name === 'read_direct_track') {
          const action = args.action_id ? directAction(args.action_id) : null;
          const draft = action ? JSON.parse(action.source) : directDraft;
          if (!draft) throw new Error(msg.harness.noDraft);
          return { duration: draft.duration, ...(action ? { base_version: action.metadata.version } : { draft_version: draftVersion }), ...readDirectTrack(draft, args) };
        }
        if (name === 'write_file' || name === 'copy_file') {
          const path = name === 'copy_file' ? args.destination : args.path;
          const content = name === 'copy_file' ? read(args.source) : args.content;
          writable(path);
          if (typeof content !== 'string' || content.length > 100000) throw new Error(msg.harness.pythonSize);
          work.set(path, content); verified.delete(path); return { path, bytes: content.length };
        }
        if (name === 'run_python') {
          writable(args.path); const source = read(args.path);
          const result = await compile(source, 'script'); signal.throwIfAborted();
          verified.set(args.path, { source, result });
          const voice = speechFor(args.speech_id);
          if (result.report.passed && voice) checkSpeech(voice.meta, voice.audio, result.report.metrics.duration);
          return { ...result.report, output: result.output, ...(voice ? { speech: speechTiming(voice.meta) } : {}) };
        }
        if (name === 'deliver_motion' || name === 'deliver_direct_motion' || name === 'edit_direct_motion') {
          if (delivered) throw new Error(msg.harness.delivered);
          if (name === 'deliver_motion') {
            const checked = verified.get(args.path);
            if (!checked?.result.report.passed || checked.source !== read(args.path)) throw new Error(msg.harness.runFirst);
            return commit(checked, args);
          }
          if (name === 'deliver_direct_motion') return validateDirect(args);
          let draft = directDraft;
          if (args.draft_version === 0 && args.action_id) {
            const action = directAction(args.action_id);
            if (action.readonly || action.metadata.version !== args.base_version) throw new Error(msg.harness.changed);
            draft = { ...JSON.parse(action.source), name: action.metadata.name, action_id: action.id, base_version: action.metadata.version };
          } else if (!draft || args.draft_version !== draftVersion || args.action_id !== undefined || args.base_version !== undefined) {
            throw new Error(msg.harness.draftVersion(draftVersion));
          }
          const revised = patchDirectTracks(draft, args.edits, robot.joint_names);
          if (args.speech_id !== undefined) revised.speech_id = args.speech_id;
          return validateDirect(revised);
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
            if (mode !== 'direct' || call.function?.name !== 'deliver_direct_motion') return;
            let progress = writes.get(index);
            if (!progress) {
              progress = { id: randomUUID(), offset: 0, depth: 0, rows: 0, displayed: -1 };
              writes.set(index, progress);
            }
            const rows = countDirectRows(call.function.arguments ?? '', progress);
            if (rows !== progress.displayed) {
              progress.displayed = rows;
              event({ type: 'tool', name: 'write_direct_frames', id: progress.id, state: 'running', rows });
            }
          };
          let assistant;
          try {
            assistant = await completion(config, [{ role: 'system', content: system }, ...session.messages], tools, signal, (delta) => { text += delta; event({ type: 'text', text }); }, directWrite);
            signal.throwIfAborted();
          } catch (error) {
            for (const { id, rows } of writes.values()) event({ type: 'tool', name: 'write_direct_frames', id, rows, state: 'error' });
            if (!delivered) throw error;
            return { delivered };
          }
          session.messages.push(assistant);
          event({ type: 'assistant', text: assistant.content || '' });
          if (!assistant.tool_calls?.length) return { delivered };
          for (const [index, call] of assistant.tool_calls.entries()) {
            let result, args;
            try { args = JSON.parse(call.function.arguments || '{}'); }
            catch { result = { error: msg.harness.invalidJson }; }
            const write = writes.get(index);
            if (write) event({ type: 'tool', name: 'write_direct_frames', id: write.id, rows: write.rows, state: result ? 'error' : 'done' });
            event({ type: 'tool', id: call.id, name: call.function.name, state: 'running' });
            try {
              if (++toolCount > 24) throw new Error(msg.harness.callLimit);
              if (!result) result = await execute(call.function.name, args);
            } catch (error) { result = { error: error.message, ...(error.output ? { output: error.output } : {}) }; }
            session.messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
            event({ type: 'tool', id: call.id, name: call.function.name, ...(call.function.name === 'write_file' && !result.error ? { source: work.get(result.path) } : {}), state: result.error || result.passed === false ? 'error' : 'done', delivered: !!result.id, result });
          }
          signal.throwIfAborted();
        }
        throw new Error(msg.harness.limitReached);
      } finally { work.clear(); verified.clear(); dialogue.clear(); }
    },
  };
}
