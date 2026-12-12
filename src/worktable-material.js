import { Matrix3, MeshPhysicalMaterial } from 'three';

const sampleWood = /* glsl */ `
float woodHash(vec2 p) {
  vec3 h = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  h += dot(h, h.yzx + 33.33);
  return fract((h.x + h.y) * h.z);
}

float woodNoise(vec2 point) {
  vec2 cell = floor(point), t = fract(point);
  t = t * t * (3.0 - 2.0 * t);
  return mix(mix(woodHash(cell), woodHash(cell + vec2(1, 0)), t.x),
             mix(woodHash(cell + vec2(0, 1)), woodHash(cell + vec2(1)), t.x), t.y) * 2.0 - 1.0;
}

float knot(vec3 p, vec2 center, vec2 size) {
  float along = p.y - center.y;
  vec2 d = vec2(p.x - center.x - 0.12 * along - 0.26 * p.z, along) / size;
  return exp(-dot(d, d));
}

vec4 worktableSurface(vec3 p) {
  vec2 warpPoint = p.xy * vec2(8.0, 2.3) + vec2(5.7, 4.3) + p.z * vec2(2.4, 0.8);
  float warp = woodNoise(warpPoint) + 0.33 * woodNoise(2.0 * warpPoint + 17.0);
  float k0 = knot(p, vec2(-0.30,  0.35), vec2(0.026, 0.25));
  float k1 = knot(p, vec2(-0.13, -0.22), vec2(0.031, 0.28));
  float k2 = knot(p, vec2( 0.08,  0.46), vec2(0.024, 0.23));
  float k3 = knot(p, vec2( 0.23, -0.31), vec2(0.025, 0.32));
  float k4 = knot(p, vec2( 0.32,  0.22), vec2(0.028, 0.24));
  float grain = p.x + 0.034 * warp + 0.019 * p.y + 0.12 * p.z
    - 0.055 * k0 + 0.077 * k1 + 0.063 * k2 - 0.057 * k3 + 0.062 * k4;
  float phase = 74.0 * grain + 0.50 * sin(48.0 * grain) + 0.14 * sin(213.0 * grain);
  float rawBand = pow(0.5 + 0.5 * cos(6.2831853 * phase), 6.0);
  float visibility = 1.0 - smoothstep(0.14, 0.77, fwidth(phase));
  float band = mix(0.2256, rawBand, visibility);
  float broad = woodNoise(vec2(29.0 * grain, 1.8 * p.y) + vec2(5.9, 3.5));
  float fibers = woodNoise(vec2(103.0 * grain, 4.0 * p.y) + vec2(17.5, 3.8));
  fibers *= 1.0 - smoothstep(0.28, 0.9, 103.0 * fwidth(grain));
  float pores = max(woodNoise(vec2(202.0 * grain, 13.0 * p.y) + vec2(18.9, 2.7)) - 0.35, 0.0);
  pores *= pores * (1.0 - smoothstep(0.28, 0.9, 202.0 * fwidth(grain)));
  float tone = 0.065 * broad + 0.058 * fibers + 0.023 * warp
    - 0.127 * band - 0.14 * pores - 0.035 * (k0 + k1 + k2 + k3 + k4);
  float roughness = 0.14 * band + 0.075 * pores + 0.055 * fibers + 0.028 * broad;
  float height = -0.000088 * rawBand + 0.00009 * broad;
  return vec4(tone, roughness, height, visibility);
}
`;

const sampleCarbon = /* glsl */ `
vec4 worktableSurface(vec3 p) {
  vec2 uv = vWorktableUv * vec2(193.0, 287.45);
  vec2 width = fwidth(uv);
  float detail = (1.0 - smoothstep(0.25, 0.82, max(width.x, width.y)))
    * smoothstep(-0.0248, -0.012, p.z);
  vec2 cell = floor(uv);
  vec2 thread = fract(uv);
  vec2 distanceToEdge = min(thread, 1.0 - thread);
  vec2 run = mod(cell + uv.yx + vec2(0.0, 2.0), 4.0);
  vec2 bundles = smoothstep(vec2(0.01), vec2(0.32), distanceToEdge)
    * smoothstep(vec2(0.0), vec2(0.27), min(run, 2.0 - run));
  float weave = bundles.x + bundles.y;
  float direction = bundles.x - bundles.y;
  float filaments = dot(bundles, cos(37.69911 * distanceToEdge))
    * (1.0 - smoothstep(0.065, 0.22, max(width.x, width.y)));
  float tone = 0.104 * (weave - 0.65) + 0.039 * direction + 0.017 * filaments;
  float roughness = 0.16 * (0.5 - weave) + 0.085 * direction;
  float height = 0.000063 * weave;
  return vec4(detail * vec2(tone, roughness), height, detail);
}
`;

const bump = /* glsl */ `
vec3 worktableBump(vec3 normal, vec2 relief) {
  vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
  vec3 r1 = cross(dy, normal), r2 = cross(normal, dx);
  float det = dot(dx, r1);
  vec3 gradient = r1 * dFdx(relief.x) + r2 * dFdy(relief.x);
  vec3 slope = sign(det) / max(abs(det), 1e-9) * gradient;
  return normalize(normal - relief.y * slope / max(1.0, 3.0 * length(slope)));
}
`;

export function applyWorktableMaterial(mesh) {
  const source = mesh.material;
  const finish = source?.name?.split('/').at(-1);
  const wood = finish === 'worktable_wood';
  if (!wood && finish !== 'worktable_light_gray') return;
  const axes = new Matrix3().set(1, 0, 0, 0, 0, -1, 0, 1, 0)
    .multiply(new Matrix3().setFromMatrix4(mesh.matrixWorld));
  const material = new MeshPhysicalMaterial({
    name: source.name,
    color: source.color,
    roughness: source.roughness,
    metalness: 0,
    clearcoat: wood ? 0.24 : 0.53,
    clearcoatRoughness: wood ? 0.42 : 0.28,
  });
  mesh.material = material;
  mesh.userData.worktable = true;
  material.customProgramCacheKey = () => finish;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.worktableAxes = { value: axes };
    shader.vertexShader = `uniform mat3 worktableAxes;
      varying vec3 vWorktablePosition;
      varying vec2 vWorktableUv;
      ${shader.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      vWorktablePosition = worktableAxes * position;
      vWorktableUv = uv;`);
    shader.fragmentShader = `varying vec3 vWorktablePosition;
      varying vec2 vWorktableUv;
      ${wood ? sampleWood : sampleCarbon}
      ${shader.fragmentShader}`
      .replace('#include <normal_pars_fragment>', `#include <normal_pars_fragment>\n${bump}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 finish = worktableSurface(vWorktablePosition);
        diffuseColor.rgb *= 1.0 + finish.x * ${wood ? 'vec3(0.83, 1.12, 1.37)' : 'vec3(1.0)'};`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + finish.y, 0.0, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = worktableBump(normal, finish.zw);`)
      .replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>
        clearcoatNormal = normalize(mix(clearcoatNormal, normal, ${wood ? '0.42' : '0.56'}));`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.clearcoatRoughness = clamp(material.clearcoatRoughness + finish.y * 0.65, 0.07, 1.0);`);
  };
}
