import { Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2 } from 'three';

export const headCamera = {
  width: 1280,
  height: 720,
  near: 0.01,
  far: 100,
  focalLength: 2.02,
  focusDistance: 0.65,
  fNumber: 2.5,
  pixelPitch: (0.003 * 1920) / 1280,
};

export function createSensor() {
  const scene = new Scene(),
    camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geometry = new PlaneGeometry(2, 2);
  let exposure = 1,
    time = null,
    level = 0.48;
  const material = new ShaderMaterial({
    uniforms: {
      colorImage: { value: null },
      depthImage: { value: null },
      resolution: { value: new Vector2() },
      clip: { value: new Vector2() },
      focus: { value: 0 },
      blurScale: { value: 0 },
      exposure: { value: 1 },
      seed: { value: 0 },
    },
    vertexShader: `varying vec2 point;
      void main() { point = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `varying vec2 point;
      uniform sampler2D colorImage, depthImage;
      uniform vec2 resolution, clip;
      uniform float focus, blurScale, exposure, seed;
      float noise(vec2 pixel) {
        vec3 p = fract(vec3(pixel.xyx) * .1031 + seed);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z) - .5;
      }
      void main() {
        float depth = texture2D(depthImage, point).r;
        float distance = clip.x * clip.y / mix(clip.y, clip.x, depth);
        float radius = min(3., blurScale * abs(1. / focus - 1. / distance));
        vec2 spread = radius / resolution;
        vec3 rgb = texture2D(colorImage, point).rgb * .5
          + (texture2D(colorImage, point + vec2(spread.x, 0.)).rgb
          + texture2D(colorImage, point - vec2(spread.x, 0.)).rgb
          + texture2D(colorImage, point + vec2(0., spread.y)).rgb
          + texture2D(colorImage, point - vec2(0., spread.y)).rgb) * .125;
        vec2 field = point * 2. - 1.;
        float vignette = 1. - .5 * pow(min(1., length(field) / 1.4142), 2.);
        vec3 signal = rgb * exposure * vignette;
        vec3 sensor = max(vec3(0.), signal + noise(gl_FragCoord.xy) * (.002 + .018 * sqrt(max(signal, vec3(0.)))));
        vec3 display = pow(min(vec3(1.), sensor / (1. + .22 * sensor)), vec3(1. / 2.2));
        gl_FragColor = vec4(display, 1.);
      }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  scene.add(new Mesh(geometry, material));
  return {
    begin(nextTime) {
      if (time === null || nextTime < time) exposure = 1;
      else if (nextTime > time) {
        const correction = Math.max(0.55, Math.min(1.8, (0.48 / Math.max(level, 0.1)) ** 2));
        exposure = Math.max(
          0.25,
          Math.min(6, exposure * correction ** (1 - Math.exp(-(nextTime - time) / 0.45))),
        );
      }
      time = nextTime;
    },
    render(renderer, source, output, profile, salt) {
      const { uniforms } = material;
      const { focalLength, focusDistance, fNumber, pixelPitch, width, height, near, far } = profile;
      uniforms.colorImage.value = source.texture;
      uniforms.depthImage.value = source.depthTexture;
      uniforms.resolution.value.set(width, height);
      uniforms.clip.value.set(near, far);
      uniforms.focus.value = focusDistance;
      uniforms.blurScale.value =
        focalLength ** 2 / (2 * fNumber * pixelPitch * (1000 - focalLength / focusDistance));
      uniforms.exposure.value = exposure;
      uniforms.seed.value = (time * 17.31 + salt * 0.13) % 1;
      renderer.setRenderTarget(output);
      renderer.render(scene, camera);
    },
    meter(value) {
      level = value;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
