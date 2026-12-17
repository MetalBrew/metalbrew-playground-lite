import { msg } from '../../locales/index.js';
import * as THREE from 'three';
import { wristCamera } from './coordinates.js';

const worldBasis = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

export function createRoboCamera(renderer, wristReference, width = 640, height = 360) {
  const cube = new THREE.WebGLCubeRenderTarget(384);
  const cubeCamera = new THREE.CubeCamera(.006, 4, cube);
  const target = new THREE.WebGLRenderTarget(width, height);
  const raster = new THREE.Scene();
  const projection = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const shader = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { cube: { value: cube.texture }, cameraWorld: { value: new THREE.Matrix3() }, aspect: { value: height / width }, angle: { value: 1.3 }, perspective: { value: false } },
    vertexShader: `varying vec2 screen; void main(){ screen = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      varying vec2 screen;
      uniform samplerCube cube;
      uniform mat3 cameraWorld;
      uniform float aspect;
      uniform float angle;
      uniform bool perspective;
      void main(){
        vec2 v = screen * vec2(1.0, -aspect);
        float r = length(v), a = r * angle;
        vec3 ray = perspective ? normalize(vec3(v * tan(angle), -1.0)) : vec3(v * (sin(a) / max(0.00001, r)), -cos(a));
        vec3 color = textureCube(cube, cameraWorld * ray).rgb;
        gl_FragColor = vec4(mix(12.92 * color, 1.055 * pow(max(vec3(0.0), color), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), color)), 1.0);
      }`,
  });
  const geometry = new THREE.PlaneGeometry(2, 2);
  raster.add(new THREE.Mesh(geometry, shader));
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  const frame = ctx.createImageData(width, height);
  const pixels = new Uint8Array(frame.data.buffer);
  const rotation = new THREE.Matrix4();
  function render(scene, observation, profile = {}) {
    const { position, orientation } = wristCamera(observation.position, observation.quaternion, wristReference, profile);
    cubeCamera.position.copy(position).applyQuaternion(worldBasis);
    shader.uniforms.cameraWorld.value.setFromMatrix4(rotation.makeRotationFromQuaternion(orientation.premultiply(worldBasis)));
    shader.uniforms.angle.value = (profile.fov ?? 139) * Math.PI / 360;
    shader.uniforms.perspective.value = !!profile.perspective;
    const previous = renderer.getRenderTarget(), tone = renderer.toneMapping;
    try {
      renderer.toneMapping = THREE.NoToneMapping;
      cubeCamera.update(renderer, scene);
      renderer.setRenderTarget(target);
      renderer.render(raster, projection);
      return renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, pixels)
        .then(() => ctx.putImageData(frame, 0, 0));
    } finally { renderer.setRenderTarget(previous); renderer.toneMapping = tone; }
  }
  async function encode() {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', .95));
    if (!blob) throw new Error(msg.notebook.encodingFailed);
    const reader = new FileReader();
    return new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  return { canvas, render, encode, dispose() { target.dispose(); cube.dispose(); shader.dispose(); geometry.dispose(); } };
}

export function createObservationScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#a6a19a');
  scene.add(new THREE.HemisphereLight('#ffffff', '#b2a7a0', 1.6));
  const fill = new THREE.DirectionalLight('#fff5e9', .65);
  fill.position.set(-3, 4, 1);
  scene.add(fill);
  return scene;
}
