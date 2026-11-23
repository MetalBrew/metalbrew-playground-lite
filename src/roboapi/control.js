import { receipt } from './api.js';

export const maxRoboTurns = 25;
export const roboTaskTimeout = 180_000;
export const instructionLanguageError = '请仅使用英文设置任务目标。';
export const hasEnglishText = (value) => /(?=\p{Script=Latin})\p{L}/u.test(value) && !/(?!\p{Script=Latin})\p{L}/u.test(value);

export async function runRoboTask({ api, model, instruction, observe, play, stop, evaluate, signal, onEvent = () => {}, maxTurns = maxRoboTurns }) {
  if (!hasEnglishText(instruction)) throw new Error(instructionLanguageError);
  let session, history = [];
  const timer = AbortSignal.timeout(roboTaskTimeout);
  const active = signal ? AbortSignal.any([signal, timer]) : timer;
  try {
    session = await api.open(model, active);
    onEvent({ phase: 'session', session: session.id });
    for (let i = 0; i < maxTurns; i++) {
      active.throwIfAborted();
      const observation = await observe(active);
      const turn = session.turn;
      await onEvent({ phase: 'observation', turn, ...observation });
      active.throwIfAborted();
      onEvent({ phase: 'request', turn });
      let block;
      try { block = await api.infer(session, instruction, observation, history, active); }
      finally { onEvent({ phase: 'response', turn }); }
      history = receipt(block, 0, 'interrupted');
      await onEvent({ phase: 'inference', turn, requestId: block.requestId, actions: block.actions, error: block.error });
      active.throwIfAborted();
      if (!block.actions) throw new Error(block.error);
      const result = await play(block.actions, active);
      history = receipt(block, result.executedSteps, result.status);
      await onEvent({ phase: 'execution', turn, ...result });
      active.throwIfAborted();
      if (result.status !== 'completed') return { status: 'interrupted', reason: result.reason };
      if (evaluate?.(result)) return { status: 'success' };
    }
    return { status: 'limit', reason: 'turns' };
  } catch (error) {
    if (timer.aborted && !signal?.aborted) return { status: 'limit', reason: 'timeout' };
    throw error;
  } finally {
    try { await stop(); }
    finally {
      if (session) {
        try { await api.close(session, history); onEvent({ phase: 'closed', session: session.id }); }
        catch (error) { onEvent({ phase: 'close-error', session: session.id, error: error.message }); }
      }
    }
  }
}
