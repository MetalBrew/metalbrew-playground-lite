import { FramebufferTexture, LinearFilter, ShaderMaterial, Vector2, Vector4 } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// Composite against the current camera's sky and unshadowed ground. Blending
// after the scene keeps occlusion between robot parts intact as they fade.
export function createIntroductionMask(renderer, scene, camera, floor, lights, invalidate) {
  const backgroundLayer = 4;
  floor.layers.enable(backgroundLayer);
  for (const light of lights) light.layers.enable(backgroundLayer);

  // The bare floor and fog vary smoothly. Cache a small display-space image
  // so the lighting, tone mapping and fog match the main viewport.
  const size = 128;
  const background = new FramebufferTexture(size, size);
  background.minFilter = background.magFilter = LinearFilter;
  const viewport = new Vector4();
  const uniforms = {
    background: { value: background },
    screenSize: { value: new Vector2() },
    center: { value: new Vector2() },
    radius: { value: new Vector2() },
    strength: { value: 0 },
  };
  const material = new ShaderMaterial({
    uniforms, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D background;
      uniform vec2 screenSize, center, radius;
      uniform float strength;
      void main() {
        vec2 pixel = vec2(vUv.x, 1.0 - vUv.y) * screenSize;
        float corner = 1.0 - smoothstep(0.25, 1.0, length(pixel / (center + radius)));
        float text = 1.0 - smoothstep(0.38, 1.0, length((pixel - center) / radius));
        float alpha = strength * mix(0.78 * corner, 0.92, text);
        if (alpha <= 0.0) discard;
        gl_FragColor = vec4(texture2D(background, vUv).rgb, alpha);
      }`,
  });
  const quad = new FullScreenQuad(material);
  let view = -1, from = 0, target = 0, start = 0, duration = 0;

  function capture() {
    const layers = camera.layers.mask, shadows = renderer.shadowMap.needsUpdate;
    const receiveShadow = floor.receiveShadow;
    renderer.getViewport(viewport);
    try {
      camera.layers.set(backgroundLayer);
      renderer.shadowMap.needsUpdate = false;
      floor.receiveShadow = false;
      const extent = size / renderer.getPixelRatio();
      renderer.setViewport(0, 0, extent, extent);
      renderer.render(scene, camera);
      renderer.copyFramebufferToTexture(background);
    } finally {
      renderer.setViewport(viewport);
      renderer.shadowMap.needsUpdate = shadows;
      floor.receiveShadow = receiveShadow;
      camera.layers.mask = layers;
    }
  }

  return {
    set(bounds, milliseconds = 0) {
      if (bounds) {
        const { left, top, width, height } = bounds;
        uniforms.center.value.set(left + width * .36, top + height * .46);
        uniforms.radius.value.set(width * .66 + 100, height * .6 + 106);
      }
      const next = bounds ? 1 : 0;
      if (target !== next || !milliseconds) {
        from = uniforms.strength.value;
        target = next;
        start = performance.now();
        duration = milliseconds;
      }
      invalidate();
    },
    refresh() { view = -1; },
    prepare(revision, width, height) {
      const t = duration ? Math.min(1, (performance.now() - start) / duration) : 1;
      uniforms.strength.value = from + (target - from) * t * t * (3 - 2 * t);
      if (t < 1) invalidate();
      if (!uniforms.strength.value || renderer.domElement.width < size || renderer.domElement.height < size) return false;
      uniforms.screenSize.value.set(width, height);
      if (view !== revision.camera) {
        capture();
        view = revision.camera;
      }
      return true;
    },
    render() {
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      try { quad.render(renderer); } finally { renderer.autoClear = autoClear; }
    },
    dispose() { quad.dispose(); material.dispose(); background.dispose(); },
  };
}
