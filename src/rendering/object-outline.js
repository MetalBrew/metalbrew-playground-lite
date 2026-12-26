import {
  Group,
  Mesh,
  InstancedMesh,
  MeshBasicMaterial,
  ShaderMaterial,
  Vector2,
  DoubleSide,
  ReplaceStencilOp,
  NotEqualStencilFunc,
} from 'three';
import { overlayLayer } from './render-state.js';
import { motion } from '../ui/lite-motion.js';

// Mask the full projected union, including recessed and overlapping surfaces.
// Only the expanded rim tests scene depth so occluders stay in front.
export function objectOutline(stage) {
  const root = new Group();
  const settings = {
    side: DoubleSide,
    depthWrite: false,
    transparent: true,
    forceSinglePass: true,
    stencilWrite: true,
    stencilRef: 8,
    stencilZPass: ReplaceStencilOp,
    stencilWriteMask: 8,
    stencilFuncMask: 8,
  };
  const mask = new MeshBasicMaterial({ ...settings, colorWrite: false, depthTest: false });
  const offset = new Vector2();
  const rim = new ShaderMaterial({
    ...settings,
    stencilFunc: NotEqualStencilFunc,
    uniforms: { offset: { value: offset }, strength: { value: 0 } },
    vertexShader: `
      uniform vec2 offset;
      void main() {
        float a = float(gl_InstanceID) * 0.785398163;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_Position.xy += vec2(cos(a),sin(a)) * offset * gl_Position.w;
      }`,
    fragmentShader: `
      uniform float strength;
      void main() {
        gl_FragColor = vec4(0.015, 0.82, 0.62, strength);
      }`,
  });
  let current,
    level = 0,
    goal,
    frame;
  function clear() {
    for (const node of root.children) node.dispose?.();
    root.clear();
    root.removeFromParent();
    current = null;
  }
  function animate() {
    const delta = goal - level;
    level += motion.reduced() || Math.abs(delta) < 0.04 ? delta : delta * 0.3;
    rim.uniforms.strength.value = level;
    stage.invalidate();
    if (!goal && !level) clear();
    else if (level !== goal) frame = requestAnimationFrame(animate);
  }
  function show(selection, selected) {
    const next = selected ? 0.98 : selection ? 0.7 : 0;
    if (selection === current && goal === next) return;
    if (selection && selection !== current) {
      clear();
      current = selection;
      stage.scene.add(root);
      for (const mesh of selection.meshes) {
        const inner = new Mesh(mesh.geometry, mask);
        const outer = new InstancedMesh(mesh.geometry, rim, 8);
        for (const node of [inner, outer]) {
          node.layers.set(overlayLayer);
          node.renderOrder = node === inner ? 1000 : 1001;
          node.matrixWorldAutoUpdate = false;
          node.matrixWorld = mesh.matrixWorld;
          node.frustumCulled = false;
          root.add(node);
        }
      }
    }
    goal = next;
    cancelAnimationFrame(frame);
    animate();
  }
  rim.onBeforeRender = (renderer) => {
    const canvas = renderer.domElement;
    const diameter = goal > 0.8 ? 4.5 : 3.4;
    offset.set(diameter / canvas.clientWidth, diameter / canvas.clientHeight);
  };
  return {
    show,
    dispose() {
      cancelAnimationFrame(frame);
      clear();
      mask.dispose();
      rim.dispose();
    },
  };
}
