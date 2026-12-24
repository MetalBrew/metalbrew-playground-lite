export const skeletonColors = ['#f4f8f7', '#00e2b2', '#ffcc91'];

export function drawSkeleton(context, size, bones, joints) {
  context.lineCap = 'round';
  for (const { a, b, color, uncertain, opacity = 1 } of bones) {
    context.globalAlpha = opacity * (uncertain ? 0.55 : 1);
    context.setLineDash(uncertain ? [size * 1.3, size] : []);
    context.beginPath();
    context.moveTo(a[0], a[1]);
    context.lineTo(b[0], b[1]);
    context.strokeStyle = '#080b0a';
    context.lineWidth = size * 1.6;
    context.stroke();
    context.strokeStyle = color;
    context.lineWidth = size;
    context.stroke();
  }
  context.setLineDash([]);
  for (const {
    point: [x, y],
    color,
    uncertain,
    tip,
    opacity = 1,
  } of joints) {
    context.globalAlpha = opacity * (uncertain ? 0.55 : 1);
    context.beginPath();
    context.arc(x, y, size * (tip ? 1.16 : 0.82), 0, 2 * Math.PI);
    context.fillStyle = color;
    context.fill();
    context.strokeStyle = '#080b0a';
    context.lineWidth = size * 0.3;
    context.stroke();
  }
  context.globalAlpha = 1;
}
