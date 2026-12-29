import { sans } from '../ui/typography.js';
import { Matrix4, Vector3 } from 'three';

export function cameraOrientation(position, target) {
  const eye = new Vector3(...position),
    center = new Vector3(...target);
  if (eye.distanceTo(center) < 0.001) throw Error('Camera and target must be distinct');
  const up =
    position[0] === target[0] && position[1] === target[1] ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
  return new Matrix4().lookAt(eye, center, up);
}
export function virtualCamera({ position = [1.05, -0.88, 1.36], target = [0.32, 0, 0.76], fov = 52 } = {}) {
  const m = cameraOrientation(position, target).elements;
  return { name: 'agent', fov, position, rotation: [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]] };
}
function canvas(width, height) {
  const node = document.createElement('canvas');
  node.width = width;
  node.height = height;
  return node.getContext('2d');
}
export async function viewImage(value, limit = Infinity, crop) {
  if (!(value instanceof Uint8Array)) throw Error('Expected an image file');
  const bitmap = await createImageBitmap(new Blob([value]));
  const [x, y, w, h] = crop || [0, 0, bitmap.width, bitmap.height];
  const scale = Math.min(1, limit / Math.max(w, h));
  let view;
  try {
    if (!w || !h || x + w > bitmap.width || y + h > bitmap.height) throw Error('Invalid image crop');
    view = canvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    view.drawImage(bitmap, x, y, w, h, 0, 0, view.canvas.width, view.canvas.height);
  } finally {
    bitmap.close();
  }
  return { image: view.canvas.toDataURL('image/png'), width: view.canvas.width, height: view.canvas.height };
}

export async function observe(ctx, input, signal) {
  if (ctx.status().backend !== 'sim')
    throw Error('Virtual cameras require SIM. Use Robot camera capture for REAL.');
  if (input.view) {
    const view = ctx.getLayer()?.cameras.get(input.view);
    if (!view || input.camera) throw Error('Choose a project view or a robot camera');
    input = { ...view, ...input };
  }
  const pose = input.camera
    ? await ctx.lab({ action: 'camera', camera: input.camera })
    : virtualCamera(input);
  const frame = await ctx.stage.captureCamera({
    ...pose,
    depth: !pose.fisheye,
  });
  signal.throwIfAborted();
  const { width, height, rgb, depth } = frame;
  const view = canvas(width, height),
    pixels = view.createImageData(width, height);
  let x = 0,
    y = 0,
    count = 0;
  const color = input.rgb,
    tolerance2 = (input.tolerance ?? 48) ** 2;
  for (let i = 0; i < width * height; i++) {
    const r = rgb[i * 3],
      g = rgb[i * 3 + 1],
      b = rgb[i * 3 + 2];
    if (color && (r - color[0]) ** 2 + (g - color[1]) ** 2 + (b - color[2]) ** 2 <= tolerance2) {
      count++;
      x += i % width;
      y += Math.floor(i / width);
    }
    const gray = input.depth && depth?.[i] ? 255 / (1 + depth[i]) : 0;
    pixels.data[i * 4] = input.depth ? gray : r;
    pixels.data[i * 4 + 1] = input.depth ? gray : g;
    pixels.data[i * 4 + 2] = input.depth ? gray : b;
    pixels.data[i * 4 + 3] = 255;
  }
  view.putImageData(pixels, 0, 0);
  const point =
    input.pixel ?? (count ? [Math.round(x / count), Math.round(y / count)] : [width >> 1, height >> 1]);
  const [u, v] = point;
  if (u >= width || v >= height) throw Error('Pixel outside frame');
  const z = depth?.[v * width + u] ?? null;
  const focal = height / (2 * Math.tan((pose.fov * Math.PI) / 360));
  const world = z
    ? pose.position.map(
        (p, i) =>
          p +
          z *
            ((pose.rotation[3 * i] * (u + 0.5 - width / 2)) / focal +
              (pose.rotation[3 * i + 1] * (height / 2 - v - 0.5)) / focal -
              pose.rotation[3 * i + 2]),
      )
    : null;
  if (input.label && (input.pixel || count)) {
    view.strokeStyle = '#00ffd5';
    view.lineWidth = 2;
    view.beginPath();
    view.arc(u, v, 7, 0, Math.PI * 2);
    view.stroke();
    view.fillStyle = 'white';
    view.shadowBlur = 4;
    view.shadowColor = 'black';
    view.font = `bold 13px ${sans}`;
    view.fillText(input.label, u + 10, v);
  }
  if (input.save) {
    const blob = await new Promise((resolve) => view.canvas.toBlob(resolve));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    signal.throwIfAborted();
    ctx.project.write(input.save, bytes, 'agent');
  }
  return {
    image: view.canvas.toDataURL('image/png'),
    width,
    height,
    pose,
    depthMeters: z,
    point,
    world,
    matchedPixels: count,
  };
}
