const weightsUrl = `${import.meta.env.BASE_URL}assets/handpose/micro-handpose-0.3.0/`;

export async function createHandDetector(maxHands) {
  const { createHandpose } = await import('@svenflow/micro-handpose');
  return createHandpose({ weightsUrl, maxHands, scoreThreshold: 0.44 });
}
