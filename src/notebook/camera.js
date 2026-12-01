import { WebGLRenderTarget, PerspectiveCamera, Matrix4, MeshDepthMaterial, RGBADepthPacking, NoBlending, NoToneMapping, Color } from 'three';
import { emissionLayer, overlayLayer } from '../render-state.js';

export function createCameraCapture(stage) {
  const width = 320, height = 240, near = .005, far = 10;
  const camera = new PerspectiveCamera(60, width / height, near, far), basis = new Matrix4().makeRotationX(-Math.PI / 2), matrix = new Matrix4();
  camera.layers.enable(emissionLayer);
  const target = new WebGLRenderTarget(width, height), pixels = new Uint8Array(width * height * 4), packed = new Uint8Array(pixels.length);
  const depthMaterial = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, blending: NoBlending });
  let pending = false;
  const capture = async (pose) => {
    if (pending) throw new Error('虚拟相机正在读取'); pending = true;
    const { renderer, scene } = stage;
    const override = scene.overrideMaterial, background = scene.background, toneMapping = renderer.toneMapping, previousTarget = renderer.getRenderTarget();
    const clearColor = renderer.getClearColor(new Color()), clearAlpha = renderer.getClearAlpha();
    const hidden = []; scene.traverse((object) => { if (object.isReflector || object.layers.mask === (1 << overlayLayer)) { hidden.push([object, object.visible]); object.visible = false; } });
    try {
      const { rotation: R, position: p } = pose;
      matrix.set(R[0], R[1], R[2], p[0], R[3], R[4], R[5], p[1], R[6], R[7], R[8], p[2], 0, 0, 0, 1).premultiply(basis);
      matrix.decompose(camera.position, camera.quaternion, camera.scale); camera.fov = pose.fov; camera.updateProjectionMatrix();
      renderer.setRenderTarget(target); renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
      const rgb = new Uint8Array(width * height * 3);
      const depth = pose.depth ? new Float32Array(width * height) : null;
      if (depth) {
        camera.layers.disable(emissionLayer);
        scene.overrideMaterial = depthMaterial; scene.background = null; renderer.toneMapping = NoToneMapping;
        renderer.setClearColor(0xffffff); renderer.clear(); renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, width, height, packed);
      }
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const src = ((height - 1 - y) * width + x) * 4, dst = y * width + x;
        rgb.set(pixels.subarray(src, src + 3), dst * 3);
        if (depth) {
          const z = packed[src] / 256 + packed[src + 1] / 65536 + packed[src + 2] / 16777216 + packed[src + 3] / 4278190080;
          depth[dst] = z >= .999999 ? 0 : near * far / (far - z * (far - near));
        }
      }
      return { ...pose, width, height, rgb: Array.from(rgb), depth: depth && Array.from(depth) };
    } finally {
      camera.layers.enable(emissionLayer);
      renderer.setClearColor(clearColor, clearAlpha); renderer.setRenderTarget(previousTarget); scene.overrideMaterial = override; scene.background = background; renderer.toneMapping = toneMapping;
      for (const [object, visible] of hidden) object.visible = visible;
      pending = false; stage.invalidate();
    }
  };
  capture.dispose = () => { target.dispose(); depthMaterial.dispose(); };
  return capture;
}
