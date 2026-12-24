import { randomUUID } from '../../../authoring/uuid.js';
import { z } from 'zod';
import { loadSpeechKey } from '../../../authoring/api-config.js';
import { studioState as state } from './store.js';
import { motionPath } from './workspace.js';
import { speechTiming } from './speech-data.js';
import { musicBrief } from './music-variety.js';
import { synthesizeMinimax } from './minimax.js';

const path = z.string().min(1);
const seconds = z.number().min(0).max(120);
const number = z.number();
const base = '/examples/D01_motion_generation/';
function summary({ id, metadata, report, example }) {
  return {
    id,
    scene: 'D01_motion_generation',
    name: metadata.name,
    version: metadata.version,
    example: !!example,
    path: motionPath(id),
    duration: report?.metrics.duration,
    frames: report?.metrics.frames,
  };
}

export function motionTools({ action, active, access, signal, media, text, editable, write, ctx }) {
  const motion = ctx.motion;
  const { music, speech } = (ctx.project.state.audio ??= { music: new Map(), speech: new Map() });
  const advanced = !!loadSpeechKey();
  function tool(name, description, schema, run) {
    return action(name, description, { ...schema, ...access }, (input, progress) => {
      active(input);
      return run(input, progress);
    });
  }
  function sound(map, id) {
    if (id === undefined) return;
    if (id === '') return null;
    if (!map.has(id)) throw Error('Unknown audio ID. Check list_motions.');
    const track = map.get(id);
    return track.samples ? { ...track, samples: track.samples.slice() } : track;
  }
  return Object.fromEntries([
    tool(
      'list_motions',
      'List motion library, selected motion, playlist and guides. Read downloaded examples directly. Use show_motion to download any other example.',
      {},
      () => ({
        music_ids: [...music.keys()],
        speech_ids: [...speech.keys()],
        motions: state.actions.map((clip) => ({
          ...summary(clip),
          downloaded: ctx.project.files.has(motionPath(clip.id)),
        })),
        selected: state.selected,
        playlist: state.playlist,
        speech: base + 'studio/' + (advanced ? 'minimax' : 'speech') + '-guide.md',
        robot: 'robot.json',
        design: base + 'motion-design.md',
        music: base + 'walzer/guide.md',
        inspiration: musicBrief(),
      }),
    ),
    tool(
      'show_motion',
      'Display an existing motion card in chat and load its files in the D01 project. Never plays it.',
      { id: path },
      async ({ id }) => {
        const clip = await motion.load(id);
        return { card: summary(clip) };
      },
    ),
    tool(
      'deliver_motion',
      'Compile a workspace JSON, validate in MuJoCo, publish to the library and display its card. For instrumental performances, check_sync against the final draft and measure_pose before delivery. Choose version and optional target id. Empty audio ID removes a track. Never plays it.',
      {
        path,
        name: path.max(60),
        id: path.optional(),
        version: z.number().int().positive(),
        scripts: z.array(path).optional(),
        music_id: z.string().optional(),
        speech_id: z.string().optional(),
      },
      async (input, progress) => {
        const { name, id, version } = input;
        if (id) await motion.load(id);
        const source = await text(input.path);
        const scripts = input.scripts && (await Promise.all(input.scripts.map(text)));
        signal.throwIfAborted();
        const result = await motion.deliver(
          {
            source,
            name,
            actionId: id,
            version,
            scripts,
            music: sound(music, input.music_id),
            speech: sound(speech, input.speech_id),
          },
          signal,
          progress,
        );
        if (!result.id) return result;
        return { card: summary(result), warnings: result.report.warnings };
      },
    ),
    tool(
      'measure_pose',
      'Measure head position and forward direction, palms and fingertips for joint maps in radians, or sample a motion JSON at times in seconds.',
      {
        poses: z.array(z.record(z.string(), number)).min(1).max(8).optional(),
        path: path.optional(),
        times: z.array(seconds).min(1).max(8).optional(),
      },
      async ({ poses, path, times }) => {
        if (poses) return { poses: await motion.call('measure_pose', poses) };
        if (!path || !times) throw Error('Specify poses or path and times');
        const { positions, report } = await motion.call('compile', { source: await text(path) });
        if (!report.passed) return report;
        const names = motion.robot().joint_names;
        const samples = times.map((t) => {
          if (t > report.metrics.duration) throw Error('Time outside clip');
          return Object.fromEntries(
            names.map((joint, i) => [joint, positions[Math.round(t * 100) * names.length + i]]),
          );
        });
        return { times, poses: await motion.call('measure_pose', samples) };
      },
    ),
    tool(
      'compose_music',
      'Read the Walzer guide and a relevant example first. Render a saved .music.js file. Inspect counts, levels and timing. Use the full saved events for note-by-note sync.',
      {
        path,
        intensity: number.min(0).max(1).optional(),
        output: path.optional(),
      },
      async ({ path, intensity, output = 'work/music.json' }) => {
        const ref = await editable(output);
        const result = await motion.call('music', { source: await text(path), intensity });
        const music_id = randomUUID();
        signal.throwIfAborted();
        music.set(music_id, result);
        const { events, ...timing } = result.timeline;
        const counts = timing.tracks.map(() => 0);
        for (const event of events) counts[event[2]]++;
        return {
          music_id,
          warnings: result.warnings,
          path: write(ref, JSON.stringify(result.timeline)),
          ...timing,
          ...result.levels,
          rendered_seconds: result.samples.length / (2 * result.sampleRate),
          notes: events.length,
          counts,
          onsets: events.slice(0, 96),
        };
      },
    ),
    tool(
      'synthesize_speech',
      'Synthesize lines from a workspace JSON array or {lines}. Read the speech guide returned by list_motions. Returns speech_id and timing JSON.',
      {
        path,
        output: path.optional(),
      },
      async ({ path, output = 'work/speech.json' }) => {
        const ref = await editable(output);
        const data = JSON.parse(await text(path));
        const lines = data.lines ?? data;
        const result = advanced
          ? await synthesizeMinimax(lines, loadSpeechKey(), signal)
          : await motion.synthesize(lines, signal);
        const speech_id = randomUUID(),
          timing = speechTiming(result.meta);
        signal.throwIfAborted();
        speech.set(speech_id, result);
        return { speech_id, path: write(ref, JSON.stringify(timing)), ...timing };
      },
    ),
    tool(
      'analyze_video',
      'Estimate and retarget video joint poses into workspace JSON.',
      {
        path,
        mirrored: z.boolean().optional(),
        output: path.optional(),
      },
      async ({ path, mirrored, output = 'work/reference.json' }) => {
        const { analyzeVideo } = await import('./references.js');
        const ref = await editable(output);
        const result = await analyzeVideo(await media(path), !!mirrored, signal, motion.scene);
        return {
          path: write(ref, JSON.stringify(result)),
          duration: result.duration,
          fps: result.fps,
          frames: result.times.length,
        };
      },
    ),
  ]);
}
