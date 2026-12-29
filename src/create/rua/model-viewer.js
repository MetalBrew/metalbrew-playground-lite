import {
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { msg } from '../../locales/index.js';

export function modelViewer(host) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const camera = new PerspectiveCamera(36, 1, 0.01, 40);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 1.2;
  controls.maxDistance = 12;
  const scene = new Scene();
  const light = new DirectionalLight(0xfff6e5, 2.4);
  light.position.set(-2, -3, 4);
  const rim = new DirectionalLight(0xccf5ff, 1.9);
  rim.position.set(3, 2, 1);
  const mesh = new Mesh(
    new BufferGeometry(),
    new MeshStandardMaterial({
      color: 0x60b0af,
      roughness: 0.52,
      side: DoubleSide,
      flatShading: true,
    }),
  );
  scene.add(mesh, light, rim, new HemisphereLight(0xe4f2ff, 0xb2bed0, 1.9));
  function draw() {
    renderer.render(scene, camera);
  }
  function fit() {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.position.set(2, -3, 2).setLength(4 / Math.min(1, camera.aspect));
    controls.update();
    draw();
  }
  controls.addEventListener('change', draw);
  const observer = new ResizeObserver(fit);
  observer.observe(host);
  return {
    reset: fit,
    show({ vertices, triangles }, id) {
      mesh.geometry.dispose();
      const shape = (mesh.geometry = new BufferGeometry());
      shape.setAttribute('position', new BufferAttribute(vertices, 3));
      shape.setIndex(new BufferAttribute(triangles, 1));
      shape.center();
      shape.computeBoundingSphere();
      mesh.scale.setScalar(1 / (shape.boundingSphere.radius || 1));
      canvas.title = msg.createMode.capPreview;
      canvas.setAttribute('aria-label', id + ' ' + canvas.title);
      host.replaceChildren(canvas);
      fit();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
