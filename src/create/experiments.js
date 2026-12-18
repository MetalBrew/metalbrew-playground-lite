import { normalizePath } from './workspace.js';

export async function experiment(ctx, { path, trials, body, target, tolerance, output = 'runs/latest', timeout = 30 }, signal, progress) {
  normalizePath(output);
  const source = ctx.project.files.get(path);
  if (typeof source !== 'string' || !path.endsWith('.py')) throw Error('Expected a Python entry file');
  const report = [];
  for (const [i, trial] of trials.entries()) {
    signal.throwIfAborted();
    progress((i + 1) + ' / ' + trials.length);
    const start = performance.now();
    const script = 'import json, random, numpy as np\ntrial = json.loads(' + JSON.stringify(JSON.stringify(trial.params ?? {})) +
      ')\nrandom.seed(' + (trial.seed ?? i) + ')\nnp.random.seed(' + (trial.seed ?? i) + ')\n' + source;
    let timedOut = false;
    let timer, initial, result, frames, state;
    try {
      await ctx.lab({ action: 'reset', qpos: trial.qpos, hold: true });
      signal.throwIfAborted();
      initial = await ctx.lab({ action: 'start-recording' });
      if (!initial.bodies.some(b => b.name === body)) throw Error('Unknown body ' + body);
      timer = setTimeout(() => {
        timedOut = true;
        if (ctx.execution.owner === 'agent') ctx.stop();
      }, timeout * 1000);
      signal.throwIfAborted();
      result = await ctx.runCode(script, path, 'agent', true);
      if (!result) throw Error('Could not start experiment');
      signal.throwIfAborted();
      state = await ctx.lab({ action: 'inspect' });
    } finally {
      clearTimeout(timer);
      if (ctx.status().ready && !ctx.status().busy && ctx.status().backend === 'sim') {
        ({ frames } = await ctx.lab({ action: 'end-recording' }));
      }
    }
    signal.throwIfAborted();
    const position = state.bodies.find(b => b.name === body).position;
    const error = Math.hypot(...position.map((n, j) => n - target[j]));
    const replay = output + '/trial-' + (i + 1) + '.json';
    ctx.project.write(replay, JSON.stringify({ scene: ctx.entry.id, path, trial, frames, final: state.qpos }), 'agent');
    report.push({ trial: i + 1, replay, position, error, success: !!result.success && error <= tolerance,
      time: state.time - initial.time, wallMs: Math.round(performance.now() - start), contacts: state.count,
      output: result.output.slice(-800), reason: timedOut ? 'Timeout' : result.reason });
  }
  const best = [...report].sort((a, b) => Number(b.success) - Number(a.success) || a.error - b.error)[0];
  const summary = { path, body, target, tolerance, successRate: report.filter(r => r.success).length / report.length, best, report };
  ctx.project.write(output + '/results.json', JSON.stringify(summary, null, 2), 'agent');
  return summary;
}

export async function replay(ctx, path, signal) {
  const run = JSON.parse(ctx.project.files.get(path));
  if (run.scene !== ctx.entry.id) throw Error('Replay belongs to ' + run.scene);
  await ctx.lab({ action: 'save', key: '@replay', hold: true });
  try {
    for (const frame of run.frames) {
      signal.throwIfAborted();
      await ctx.lab({ action: 'forward', qpos: frame.qpos });
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    await ctx.lab({ action: 'forward', qpos: run.final });
    return { frames: run.frames.length };
  } finally {
    if (ctx.status().ready && ctx.status().backend === 'sim') await ctx.lab({ action: 'restore', key: '@replay', resume: true });
  }
}
