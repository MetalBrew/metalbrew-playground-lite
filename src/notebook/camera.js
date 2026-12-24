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
  DepthTexture,
  HalfFloatType,
} from 'three';
import { emissionLayer, overlayLayer } from '../rendering/render-state.js';
import { createSensor } from './head-camera.js';

export function createCameraCapture(stage) {
  const width = 320,
    height = 240,
    near = 0.005,
    far = 10;
  const camera = new PerspectiveCamera(60, width / height, near, far),
    basis = new Matrix4().makeRotationX(-Math.PI / 2),
    matrix = new Matrix4();
  camera.layers.enable(emissionLayer);
  const target = new WebGLRenderTarget(width, height);
  const depthMaterial = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, blending: NoBlending });
  let queue = Promise.resolve(),
    sensor,
    opticalTarget,
    sensorTarget,
    canvas;
  const standard = { width, height, target, pixels: [], packed: [] };
  let inspection, depthTarget;
  const capture = (pose) => run(() => read(() => renderFrame(pose)));
  capture.batch = (poses) => run(() => Promise.all(poses.map((pose, i) => read(() => renderFrame(pose, i)))));
  async function renderFrame(pose, index = 0) {
    if (pose.resolution) {
      const [w, h] = pose.resolution;
      if (![w, h].every((x) => Number.isInteger(x) && x >= 1 && x <= 4096) || w * h > 8388608)
        throw Error('Invalid camera dimensions');
      if (inspection?.width !== w || inspection.height !== h) {
        inspection?.target.dispose();
        const target = new WebGLRenderTarget(w, h, { samples: 4 });
        inspection = {
          width: w,
          height: h,
          target,
          pixels: [],
          packed: [],
        };
      }
    }
    if (!Number.isFinite(pose.ev ?? 0)) throw Error('Invalid exposure compensation');
    const source = pose.resolution ? inspection : standard;
    const { width, height, target } = source;
    const pixels = (source.pixels[index] ??= new Uint8Array(width * height * 4));
    const packed = pose.depth && (source.packed[index] ??= new Uint8Array(pixels.length));
    const clip = pose.name.startsWith('head_') ? 0.05 : near;
    project(pose, width, height, clip, far);
    const { renderer, scene } = stage;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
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
    camera.fov = pose.profile
      ? (2 * Math.atan((h * pose.profile.pixelPitch) / (2 * pose.profile.focalLength)) * 180) / Math.PI
      : pose.fov;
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
      background = scene.background,
      toneMapping = renderer.toneMapping,
      previousTarget = renderer.getRenderTarget();
    const clearColor = renderer.getClearColor(new Color()),
      clearAlpha = renderer.getClearAlpha();
    const hidden = [];
    scene.traverse((object) => {
      if (object.isReflector || object.layers.mask === 1 << overlayLayer) {
        hidden.push([object, object.visible]);
        object.visible = false;
      }
    });
    try {
      return render();
    } finally {
      camera.layers.enable(emissionLayer);
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.setRenderTarget(previousTarget);
      scene.overrideMaterial = override;
      scene.background = background;
      renderer.toneMapping = toneMapping;
      for (const [object, visible] of hidden) object.visible = visible;
      stage.invalidate();
    }
  }

  capture.jpeg = async (poses) => {
    const { profile, w, h, images } = await run(() =>
      read(async () => {
        const { renderer, scene } = stage;
        const profile = poses[0].profile;
        const { width: w, height: h, near: n, far: f } = profile ?? { width, height, near, far };
        let output = target;
        if (profile) {
          sensor ??= createSensor();
          opticalTarget ??= new WebGLRenderTarget(w, h, {
            type: HalfFloatType,
            depthTexture: new DepthTexture(w, h),
          });
          sensorTarget ??= new WebGLRenderTarget(w, h, { depthBuffer: false });
          renderer.toneMapping = NoToneMapping;
          sensor.begin(performance.now() / 1000);
          output = sensorTarget;
        }
        const frames = poses.map((pose, i) => {
          project(pose, w, h, n, f);
          renderer.setRenderTarget(profile ? opticalTarget : output);
          renderer.render(scene, camera);
          if (profile) sensor.render(renderer, opticalTarget, sensorTarget, pose.profile, i);
          const pixels = new Uint8Array(w * h * 4);
          return renderer.readRenderTargetPixelsAsync(output, 0, 0, w, h, pixels).then(() => pixels);
        });
        return { profile, w, h, images: await Promise.all(frames) };
      }),
    );
    canvas ??= document.createElement('canvas');
    if (canvas.width !== w * poses.length) canvas.width = w * poses.length;
    if (canvas.height !== h) canvas.height = h;
    const context = canvas.getContext('2d', { alpha: false });
    const eye = context.createImageData(w, h),
      rowSize = w * 4;
    let luminance = 0,
      samples = 0;
    for (const [i, raw] of images.entries()) {
      for (let y = 0; y < h; y++) {
        const start = (h - 1 - y) * rowSize;
        eye.data.set(raw.subarray(start, start + rowSize), y * rowSize);
      }
      if (profile)
        for (let y = h * 0.25; y < h * 0.75; y += 32)
          for (let x = w * 0.2; x < w * 0.8; x += 32) {
            const index = (Math.floor(y) * w + Math.floor(x)) * 4;
            luminance += 0.2126 * raw[index] + 0.7152 * raw[index + 1] + 0.0722 * raw[index + 2];
            samples++;
          }
      context.putImageData(eye, i * w, 0);
    }
    if (profile && samples) sensor.meter(luminance / (255 * samples));
    const image = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error(msg.notebook.encodingFailed))),
        'image/jpeg',
        0.91,
      ),
    );
    return new Uint8Array(await image.arrayBuffer());
  };
  capture.dispose = () => {
    target.dispose();
    inspection?.target.dispose();
    depthTarget?.dispose();
    depthMaterial.dispose();
    opticalTarget?.depthTexture.dispose();
    opticalTarget?.dispose();
    sensorTarget?.dispose();
    sensor?.dispose();
  };
  return capture;
}
