export function frameBuffers(frame) {
  if (frame.jpeg) return [frame.jpeg.buffer];
  if (!frame.rgb) return [];
  return frame.depth ? [frame.rgb.buffer, frame.depth.buffer] : [frame.rgb.buffer];
}

export function replyBuffers(reply) {
  if (reply?.images) return reply.images.map((image) => image.buffer);
  if (reply?.views) return [...new Set(Object.values(reply.views).flatMap(frameBuffers))];
  if (reply?.frame) return frameBuffers(reply);
}
