import { msg } from '../language.js';
import { receipt } from './api.js';

export const maxRoboTurns = 25;
export const roboTaskTimeout = 180_000;
export const instructionLanguageError = msg.roboapi.englishRequired;
export const hasEnglishText = (value) => /(?=\p{Script=Latin})\p{L}/u.test(value) && !/(?!\p{Script=Latin})\p{L}/u.test(value);

export async function runRoboTask({ api, model, instruction, observe, play, stop, armJudge, signal, onEvent = () => {}, maxTurns = maxRoboTurns }) {
  if (!hasEnglishText(instruction)) throw new Error(instructionLanguageError);
  let session, pendingTurn, stopping, history = [];
  const timer = AbortSignal.timeout(roboTaskTimeout);
  const active = signal ? AbortSignal.any([signal, timer]) : timer;
  const halt = () => stopping ??= Promise.resolve().then(stop).catch((error) => onEvent({ phase: 'stop-error', error: error.message }));
  active.addEventListener('abort', halt, { once: true });
  try {
    active.throwIfAborted();
    if (armJudge) {
      await armJudge();
      active.throwIfAborted();
    }
    session = await api.open(model);
    onEvent({ phase: 'session', session: session.id });
    for (let i = 0; i < maxTurns; i++) {
      active.throwIfAborted();
      const observation = await observe(active);
      if (observation.matched) return { status: 'success' };
      const turn = session.turn;
      await onEvent({ phase: 'observation', turn, ...observation });
      active.throwIfAborted();
      onEvent({ phase: 'request', turn });
      let block;
      pendingTurn = turn;
      try {
        block = await api.infer(session, instruction, observation, history);
        pendingTurn = undefined;
        history = receipt(block, 0, 'interrupted');
      }
      finally { onEvent({ phase: 'response', turn }); }
      active.throwIfAborted();
      await onEvent({ phase: 'inference', turn, requestId: block.requestId, actions: block.actions, error: block.error });
      if (!block.actions) throw new Error(block.error);
      let result;
      try {
        result = await play(block.actions, active);
      } catch (error) {
        if (error.execution) history = receipt(block, error.execution.executedSteps, error.execution.status);
        throw error;
      }
      history = receipt(block, result.executedSteps, result.status);
      await onEvent({ phase: 'execution', turn, ...result });
      active.throwIfAborted();
      if (result.matched) return { status: 'success' };
      if (result.status !== 'completed') return { status: 'interrupted', reason: result.reason };
    }
    return { status: 'limit', reason: 'turns' };
  } catch (error) {
    if (timer.aborted && !signal?.aborted) return { status: 'limit', reason: 'timeout' };
    active.throwIfAborted();
    throw error;
  } finally {
    active.removeEventListener('abort', halt);
    try { await halt(); }
    finally {
      if (session) {
        onEvent({ phase: 'closing', session: session.id });
        try { await api.close(session, history, pendingTurn); onEvent({ phase: 'closed', session: session.id }); }
        catch (error) { onEvent({ phase: 'close-error', session: session.id, error: error.message }); }
      }
    }
  }
}
