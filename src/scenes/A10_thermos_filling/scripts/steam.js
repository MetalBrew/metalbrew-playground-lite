import {
  Box3,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Ray,
  ShaderMaterial,
  Vector3,
} from 'three';
import { boilingTemperature } from '@lite/shared/liquid/physics.js';

const count = 24;
const steamTemperature = 70;

export function bottleSteam(root, invalidate) {
  const geometry = new InstancedBufferGeometry().copy(new PlaneGeometry(1, 1));
  geometry.instanceCount = count;
  geometry.setAttribute(
    'seed',
    new InstancedBufferAttribute(
      Float32Array.from({ length: count }, (_, i) => i / count),
      1,
    ),
  );
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: { time: { value: 0 }, strength: { value: 0 }, tint: { value: new Color('#e4eef2') } },
    vertexShader: `
      attribute float seed;
      uniform float time;
      varying vec2 shape;
      varying vec3 vapor;
      void main() {
        float phase = time * .62 + seed;
        float age = fract(phase);
        float angle = seed * 150.8 + floor(phase) * 2.4;
        float rise = age * (.205 + .045 * sin(angle));
        float spread = .003 + .046 * age * age;
        vec3 drift = vec3(cos(angle + 2.5 * age) * spread + .025 * age * age, rise, sin(angle - 1.5 * age) * spread);
        vec4 center = modelViewMatrix * vec4(0., 0., 0., 1.) + viewMatrix * vec4(drift, 0.);
        float size = mix(.025, .115, age);
        float spin = angle + age * 1.8;
        vec2 quad = position.xy * vec2(size, size * 1.28);
        center.xy += mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * quad;
        shape = uv * 2. - 1.;
        vapor = vec3(age, angle, smoothstep(0., .11, age) * pow(1. - age, .85));
        gl_Position = projectionMatrix * center;
      }
    `,
    fragmentShader: `
      uniform float strength;
      uniform vec3 tint;
      varying vec2 shape;
      varying vec3 vapor;
      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * .1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
      }
      void main() {
        vec2 p = shape * 2.6 + vec2(vapor.y, -vapor.x * 2.);
        float swirl = noise(p * .72);
        float density = .57 * noise(p + vec2(swirl, -swirl) * 1.6) + .28 * noise(p * 2.2) + .15 * noise(p * 4.1);
        float edge = 1. - smoothstep(.12, .99, length(shape));
        float alpha = edge * smoothstep(.17, .79, density) * vapor.z * strength * .44;
        gl_FragColor = vec4(tint, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'thermos_steam';
  mesh.frustumCulled = mesh.visible = false;
  let target = 0,
    last = performance.now();

  function fade() {
    const now = performance.now();
    const strength = material.uniforms.strength;
    const remaining = (strength.value - target) * Math.exp((last - now) / 120);
    last = now;
    strength.value = Math.abs(remaining) < 0.001 ? target : target + remaining;
    mesh.visible = target > 0 || strength.value > 0;
  }

  mesh.onBeforeRender = () => {
    fade();
    if (material.uniforms.strength.value !== target) invalidate?.();
  };

  const inverse = new Matrix4(),
    transform = new Matrix4(),
    bounds = new Box3();
  const lids = root.children
    .filter(({ userData }) => ['objects/cup', 'objects/stopper'].includes(userData.name))
    .map((body) => {
      const box = new Box3();
      inverse.copy(body.matrixWorld).invert();
      body.traverse((part) => {
        if (!part.isMesh) return;
        part.geometry.computeBoundingBox();
        box.union(
          bounds
            .copy(part.geometry.boundingBox)
            .applyMatrix4(transform.multiplyMatrices(inverse, part.matrixWorld)),
        );
      });
      return { id: body.userData.mujoco_body, box };
    });
  const ray = new Ray(),
    up = new Vector3(),
    lidPosition = new Vector3(),
    hit = new Vector3();
  const rotation = new Quaternion();

  function mouthCovered(poses, visualBodies) {
    for (const { id, box } of lids) {
      const offset = (visualBodies?.[id] ?? id) * 7;
      if (offset < 0 || offset + 6 >= poses.length) continue;
      lidPosition.fromArray(poses, offset);
      rotation.set(poses[offset + 4], poses[offset + 5], poses[offset + 6], poses[offset + 3]).conjugate();
      ray.origin.copy(mesh.position).sub(lidPosition).applyQuaternion(rotation);
      ray.direction.copy(up).applyQuaternion(rotation);
      if (
        box.containsPoint(ray.origin) ||
        (ray.intersectBox(box, hit) && hit.distanceToSquared(ray.origin) < 0.021 ** 2)
      )
        return true;
    }
    return false;
  }

  return {
    mesh,
    reset() {
      target = material.uniforms.strength.value = 0;
      mesh.visible = false;
    },
    update(state, time, poses, flaskPosition, flaskRotation, visualBodies) {
      mesh.castShadow = mesh.receiveShadow = false;
      fade();
      target = 0;
      if (state) {
        mesh.position
          .set(0, 0, state.mouth + 0.003)
          .applyQuaternion(flaskRotation)
          .add(flaskPosition);
        material.uniforms.time.value = time;
        if (state.volume && state.temperature > steamTemperature && !state.sealed && !state.covered) {
          up.set(0, 0, 1).applyQuaternion(flaskRotation);
          if (!mouthCovered(poses, visualBodies)) {
            const heat = Math.min(
              1,
              (state.temperature - steamTemperature) / (boilingTemperature - steamTemperature),
            );
            target = heat ** 4;
          }
        }
      }
      mesh.visible = target > 0 || material.uniforms.strength.value > 0;
    },
  };
}
