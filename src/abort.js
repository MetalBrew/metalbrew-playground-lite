export function anySignal(signals) {
  if (AbortSignal.any) return AbortSignal.any(signals);
  const controller = new AbortController();
  const abort = ({ target }) => controller.abort(target.reason);
  for (const source of signals) {
    if (source.aborted) {
      controller.abort(source.reason);
      break;
    }
    source.addEventListener('abort', abort, { once: true, signal: controller.signal });
  }
  return controller.signal;
}
