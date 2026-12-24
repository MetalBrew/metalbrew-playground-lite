import { pause } from '../ui/pause.js';

export async function replay(ctx, path, signal) {
  const frames = JSON.parse(ctx.project.files.get(path));
  if (!Array.isArray(frames) || !frames.length) throw Error('Expected trajectory frames');
  let previous = -Infinity;
  for (const frame of frames) {
    if (!Number.isFinite(frame?.time) || frame.time <= previous || !Array.isArray(frame.qpos))
      throw Error('Expected increasing timestamps and qpos arrays');
    previous = frame.time;
  }
  signal.throwIfAborted();
  await ctx.lab({ action: 'save', key: '@replay', hold: true });
  try {
    const origin = performance.now() - frames[0].time * 1000;
    for (const frame of frames) {
      const remaining = origin + frame.time * 1000 - performance.now();
      if (remaining > 0) await pause(remaining, signal);
      signal.throwIfAborted();
      await ctx.lab({ action: 'forward', qpos: frame.qpos });
    }
    return { frames: frames.length };
  } finally {
    if (ctx.status().ready && ctx.status().backend === 'sim')
      await ctx.lab({ action: 'restore', key: '@replay', resume: true });
  }
}
