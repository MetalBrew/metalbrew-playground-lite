import {
  AdditiveBlending,
  Color,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SRGBColorSpace,
} from 'three';
import { emissionLayer } from './render-state.js';

export function indicatorGlow(lamp) {
  if (!lamp) return () => {};
  const { h, s, l } = lamp.material.color.getHSL({}, SRGBColorSpace);
  const core = new Mesh(
    lamp.geometry,
    new MeshBasicMaterial({
      color: new Color().setHSL(h, s, Math.max(l, 0.87), SRGBColorSpace),
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
      side: lamp.material.side,
    }),
  );
  core.layers.set(emissionLayer);
  core.renderOrder = 1;
  core.visible = false;
  lamp.geometry.computeBoundingSphere();
  const radius = Math.max(0.021, lamp.geometry.boundingSphere.radius * 3.6);
  const halo = new Mesh(
    new PlaneGeometry(1, 1),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: AdditiveBlending,
      uniforms: { tint: { value: lamp.material.color }, radius: { value: radius } },
      vertexShader: `
      uniform float radius;
      varying vec2 shape;
      void main() {
        vec4 center = modelViewMatrix * vec4(0., 0., 0., 1.);
        center.xy += position.xy * 2. * max(radius, -center.z * .011);
        center.z += radius * .3;
        shape = uv * 2. - 1.;
        gl_Position = projectionMatrix * center;
      }
    `,
      fragmentShader: `
      uniform vec3 tint;
      varying vec2 shape;
      void main() {
        float r = dot(shape, shape);
        float falloff = (.45 * exp(-17. * r) + .20 * exp(-4.4 * r)) * (1. - smoothstep(.55, 1., r));
        gl_FragColor = vec4(mix(tint, vec3(1.), .22), falloff);
        #include <colorspace_fragment>
      }
    `,
    }),
  );
  halo.layers.set(emissionLayer);
  halo.frustumCulled = false;
  halo.visible = false;
  lamp.add(core, halo);
  lamp.material.emissive.copy(lamp.material.color);
  lamp.material.emissiveIntensity = 0;
  return (on) => {
    if (on === halo.visible) return;
    core.visible = halo.visible = on;
    lamp.material.emissiveIntensity = on ? 4.8 : 0;
  };
}
