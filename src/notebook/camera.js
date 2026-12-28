import { msg } from '../locales/index.js';
import {
  WebGLRenderTarget,
  PerspectiveCamera,
  Matrix4,
  MeshDepthMaterial,
  RGBADepthPacking,
  NoBlending,
  NoToneMapping,
  Color,
} from 'three';
import { createCameraOutput } from '../rendering/camera-output.js';
import { emissionLayer } from '../rendering/render-state.js';
import { cameraResolution } from '../simulation/wrist-camera-mounts.js';
export function createCameraCapture(stage) {
  const [width, height] = cameraResolution,
    near = 0.005,
    far = 10;
  const camera = new PerspectiveCamera(60, width / height, near, far),
    basis = new Matrix4().makeRotationX(-Math.PI / 2),
    matrix = new Matrix4();
  camera.layers.enable(emissionLayer);
  function createSource(width, height, samples) {
    return {
      width,
      height,
      pipeline: createCameraOutput(stage, camera, width, height, samples),
      pixels: [],
      packed: [],
    };
  }
  const depthMaterial = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, blending: NoBlending });
  let queue = Promise.resolve(),
    canvas;
  const standard = createSource(width, height, 0);
  let inspection, wide, live, depthTarget;
  const capture = (pose) =>
    stage.viewport ? stage.viewport.call('camera', pose) : run(() => read(() => renderFrame(pose)));
  capture.batch = (poses, partial = false) =>
    stage.viewport
      ? stage.viewport.call('batch', { poses, partial })
      : run(() => {
          const frames = poses.map((pose, i) => read(() => renderFrame(pose, i)));
          return partial ? Promise.allSettled(frames) : Promise.all(frames);
        });
  async function renderFrame(pose, index = 0) {
    const source = sourceFor(pose);
    if (!Number.isFinite(pose.ev ?? 0)) throw Error('Invalid exposure compensation');
    const { width, height, pipeline } = source;
    const pixels = (source.pixels[index] ??= new Uint8Array(width * height * 4));
    const packed = pose.depth && (source.packed[index] ??= new Uint8Array(pixels.length));
    const clip = pose.fisheye || pose.name.startsWith('head_') ? 0.05 : near;
    project(pose, width, height, clip, far);
    const { renderer, scene } = stage;
    const target = pipeline.render(pose.fisheye, pose.live);
    const reads = [renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, pixels)];
    const gain = 2 ** (pose.ev ?? 0);
    const rgb = new Uint8ClampedArray(width * height * 3);
    const depth = pose.depth ? new Float32Array(width * height) : undefined;
    if (depth) {
      depthTarget ??= new WebGLRenderTarget(width, height);
      depthTarget.setSize(width, height);
      renderer.setRenderTarget(depthTarget);
      camera.layers.disable(emissionLayer);
      scene.overrideMaterial = depthMaterial;
      scene.background = null;
      renderer.toneMapping = NoToneMapping;
      renderer.setClearColor(0xffffff);
      renderer.clear();
      renderer.render(scene, camera);
      reads.push(renderer.readRenderTargetPixelsAsync(depthTarget, 0, 0, width, height, packed));
    }
    await Promise.all(reads);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const src = ((height - 1 - y) * width + x) * 4,
          dst = y * width + x;
        rgb[dst * 3] = pixels[src] * gain;
        rgb[dst * 3 + 1] = pixels[src + 1] * gain;
        rgb[dst * 3 + 2] = pixels[src + 2] * gain;
        if (depth) {
          const z =
            packed[src] / 256 +
            packed[src + 1] / 65536 +
            packed[src + 2] / 16777216 +
            packed[src + 3] / 4278190080;
          depth[dst] = z >= 0.999999 ? 0 : (clip * far) / (far - z * (far - clip));
        }
      }
    return { ...pose, width, height, rgb: new Uint8Array(rgb.buffer), depth };
  }

  function project(pose, w, h, n, f) {
    const { rotation: R, position: p } = pose;
    matrix
      .set(R[0], R[1], R[2], p[0], R[3], R[4], R[5], p[1], R[6], R[7], R[8], p[2], 0, 0, 0, 1)
      .premultiply(basis);
    matrix.decompose(camera.position, camera.quaternion, camera.scale);
    camera.aspect = w / h;
    camera.near = n;
    camera.far = f;
    if (pose.fisheye) return;
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
  }

  function run(render) {
    const result = queue.then(render);
    queue = result.catch(() => {});
    return result;
  }
  function read(render) {
    const { renderer, scene } = stage;
    const override = scene.overrideMaterial,
      toneMapping = renderer.toneMapping;
    const clearColor = renderer.getClearColor(new Color()),
      clearAlpha = renderer.getClearAlpha();
    try {
      return stage.withCameraScene(render);
    } finally {
      camera.layers.enable(emissionLayer);
      renderer.setClearColor(clearColor, clearAlpha);
      scene.overrideMaterial = override;
      renderer.toneMapping = toneMapping;
      stage.invalidate();
    }
  }

  function sourceFor(pose) {
    const [w, h] = pose.resolution ?? cameraResolution;
    if (w === width && h === height) return standard;
    if (![w, h].every((x) => Number.isInteger(x) && x >= 1 && x <= 4096) || w * h > 8388608)
      throw Error('Invalid camera dimensions');
    if (pose.live) {
      if (live?.width !== w || live.height !== h) {
        live?.pipeline.dispose();
        live = createSource(w, h, 0);
      }
      return live;
    }
    const source = pose.fisheye ? wide : inspection;
    if (source?.width === w && source.height === h) return source;
    source?.pipeline.dispose();
    return pose.fisheye ? (wide = createSource(w, h, 0)) : (inspection = createSource(w, h, 4));
  }

  capture.jpeg = (pose) =>
    stage.viewport
      ? stage.viewport.call('jpeg', pose)
      : run(async () => {
          const source = sourceFor(pose);
          const { width: w, height: h, pipeline } = source;
          const pixels = (source.pixels[0] ??= new Uint8Array(w * h * 4));
          await read(() => {
            project(pose, w, h, pose.fisheye ? 0.05 : near, far);
            return stage.renderer.readRenderTargetPixelsAsync(
              pipeline.render(pose.fisheye),
              0,
              0,
              w,
              h,
              pixels,
            );
          });
          canvas ??= document.createElement('canvas');
          if (canvas.width !== w) canvas.width = w;
          if (canvas.height !== h) canvas.height = h;
          const context = canvas.getContext('2d', { alpha: false });
          const image = (source.image ??= context.createImageData(w, h));
          const stride = w * 4;
          for (let y = 0; y < h; y++)
            image.data.set(pixels.subarray((h - 1 - y) * stride, (h - y) * stride), y * stride);
          context.putImageData(image, 0, 0);
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.91));
          if (!blob) throw new Error(msg.notebook.encodingFailed);
          return new Uint8Array(await blob.arrayBuffer());
        });
  capture.dispose = () => {
    standard.pipeline.dispose();
    wide?.pipeline.dispose();
    live?.pipeline.dispose();
    inspection?.pipeline.dispose();
    depthTarget?.dispose();
    depthMaterial.dispose();
  };
  return capture;
}
