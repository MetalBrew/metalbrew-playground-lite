import { DynamicDrawUsage, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { manifest, modelResources } from './runtime.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { createTeleopRuler } from './teleop-ruler.js';

export function createStage(canvas, { immersive = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !immersive, stencil: true });
  renderer.setPixelRatio(immersive ? 1 : Math.min(window.devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#141414');
  scene.fog = new THREE.FogExp2('#141414', 0.085);
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(room, 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.25;
  const teleopRuler = createTeleopRuler();
  scene.add(teleopRuler.group);
  room.dispose();
  pmrem.dispose();

  const key = new THREE.DirectionalLight('#fff3e3', 1.2);
  key.position.set(2.5, 5, 2);
  key.target.position.set(0.3, 0.7, 0);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(immersive ? 1024 : 2048);
  Object.assign(key.shadow.camera, {
    left: -2.8, right: 2.8, top: 2.8, bottom: -2.8, near: 0.5, far: 12,
  });
  key.shadow.normalBias = 0.012;
  key.shadow.bias = -0.0001;
  scene.add(key, key.target);
  scene.add(new THREE.HemisphereLight('#eeeeee', '#5b5b5b', 0.5));
  const accentColor = new THREE.Color('#00b992');
  const { h, s, l } = accentColor.getHSL({}, THREE.SRGBColorSpace);
  const leftAccent = new THREE.DirectionalLight(accentColor, 2.6);
  leftAccent.position.set(-1.5, 1.8, 1);
  leftAccent.target.position.set(0.2, 1.1, 0);
  scene.add(leftAccent, leftAccent.target);
  const rightAccent = new THREE.DirectionalLight(new THREE.Color().setHSL(h, s / 2, l, THREE.SRGBColorSpace), 2.2);
  rightAccent.position.set(1.5, 1.6, -1.8);
  rightAccent.target.position.set(0.2, 1.1, 0);
  scene.add(rightAccent, rightAccent.target);

  const floorGeometry = new THREE.PlaneGeometry(120, 120);
  const floor = new THREE.Mesh(floorGeometry, new THREE.MeshStandardMaterial({
    color: '#151515', roughness: 0.92, metalness: 0.08,
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.012;
  floor.receiveShadow = true;
  scene.add(floor);

  const reflection = new Reflector(new THREE.PlaneGeometry(32, 32), {
    textureWidth: 128,
    textureHeight: 128,
    multisample: 0,
    clipBias: 0.003,
    shader: {
      name: 'MatteFloorReflection',
      uniforms: Reflector.ReflectorShader.uniforms,
      vertexShader: `
        uniform mat4 textureMatrix;
        varying vec4 vUv;
        varying vec3 vWorldPosition;
        void main() {
          vUv = textureMatrix * vec4(position, 1.0);
          vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        varying vec4 vUv;
        varying vec3 vWorldPosition;
        void main() {
          if (vUv.w <= 0.0) discard;
          vec2 uv = vUv.xy / vUv.w;
          if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) discard;
          vec3 reflected = vec3(0.0);
          for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
            float weight = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
            reflected += texture2D(tDiffuse, uv + vec2(float(x), float(y)) / 128.0).rgb * weight / 16.0;
          }
          float fade = 1.0 - smoothstep(1.5, 7.0, length(vWorldPosition.xz));
          gl_FragColor = vec4(reflected, 0.16 * fade);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    },
  });
  const reflectionTexture = reflection.getRenderTarget().texture;
  reflectionTexture.generateMipmaps = false;
  reflectionTexture.minFilter = THREE.LinearFilter;
  reflection.material.transparent = true;
  reflection.material.depthWrite = false;
  reflection.rotation.x = -Math.PI / 2;
  reflection.position.y = -0.008;
  reflection.renderOrder = 1;
  const renderReflection = reflection.onBeforeRender;
  reflection.onBeforeRender = function (renderer, scene, camera, ...args) {
    this.getReflectionCamera(camera).layers.set(0);
    renderReflection.call(this, renderer, scene, camera, ...args);
  };
  scene.add(reflection);
  reflection.visible = !immersive;

  for (const [divisions, opacity] of [[120, 0.08], [30, 0.16]]) {
    const grid = new THREE.GridHelper(30, divisions, '#8c8c8c', '#8c8c8c');
    grid.position.y = -0.004;
    grid.material.transparent = true;
    grid.material.opacity = opacity;
    grid.material.depthWrite = false;
    grid.renderOrder = 2;
    scene.add(grid);
  }

  const camera = new THREE.PerspectiveCamera(38, 1, 0.03, 100);
  const controls = new OrbitControls(camera, canvas);
  controls.enabled = !immersive;
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = false;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN,
  };
  controls.minPolarAngle = 0.08;
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.minDistance = 0.5;
  controls.maxDistance = 12;

  camera.position.set(2.7, 2.0, 3.0);
  controls.target.set(0.3, 0.65, 0);
  controls.update();
  let active = null;
  let tick = null;
  let onTarget = null;
  let handlesEnabled = false;
  let handleMask = [true, true];
  let loading = false;
  let handleMode = 'mixed', hovered = null, dragged = null;
  let frame = 0;
  let viewInsets = null;
  const basis = new THREE.Matrix4().makeRotationX(-Math.PI / 2), inverseBasis = basis.clone().invert(), handleMatrix = new THREE.Matrix4();
  const handles = [0, 1].map((side) => {
    const target = new THREE.Object3D();
    scene.add(target);
    const transforms = ['translate', 'rotate'].map((mode) => {
      const handle = new TransformControls(camera, canvas);
      handle.setMode(mode);
      handle.setSpace('local');
      handle.attach(target);
      const helper = handle.getHelper();
      helper.visible = false;
      handle.enabled = false;
      helper.traverse((object) => object.layers.set(1));
      handle.getRaycaster().layers.enable(1);
      scene.add(helper);
      handle.addEventListener('dragging-changed', ({ value }) => {
        dragged = value ? handle : null;
        controls.enabled = !value && !loading;
        refreshHandles();
      });
      handle.addEventListener('change', invalidate);
      handle.addEventListener('objectChange', () => {
        target.updateMatrixWorld();
        handleMatrix.copy(inverseBasis).multiply(target.matrixWorld).multiply(basis);
        const e = handleMatrix.elements;
        onTarget?.(side, [[e[0], e[4], e[8], e[12]], [e[1], e[5], e[9], e[13]], [e[2], e[6], e[10], e[14]], [0, 0, 0, 1]]);
        invalidate();
      });
      return { handle, helper, mode, resize: createHandleStyle(handle) };
    });
    return { target, transforms };
  });
  const projected = new THREE.Vector3();
  function refreshHandles() {
    handles.forEach(({ transforms }, side) => transforms.forEach(({ handle, helper, mode }) => {
      helper.visible = handleMask[side] && !loading && handlesEnabled && !!active && (handleMode === 'mixed' || handleMode === mode) && (!dragged || dragged === handle);
      handle.enabled = helper.visible && (dragged === handle || hovered === handle);
    }));
  }
  function hoverHandle(event) {
    if (dragged || (event.type === 'pointermove' && event.buttons)) return;
    const box = canvas.getBoundingClientRect();
    const pointer = { x: (event.clientX - box.left) / box.width * 2 - 1, y: 1 - (event.clientY - box.top) / box.height * 2, button: event.button };
    let next = null, distance = Infinity;
    handles.forEach(({ target, transforms }) => {
      target.getWorldPosition(projected).project(camera);
      const d = Math.hypot(projected.x - pointer.x, projected.y - pointer.y);
      transforms.forEach(({ handle, helper }) => {
        handle.axis = null;
        if (!helper.visible) return;
        helper.updateMatrixWorld(true);
        handle.pointerHover(pointer);
        if (handle.axis && d < distance) { next = handle; distance = d; }
      });
    });
    handles.forEach(({ transforms }) => transforms.forEach(({ handle }) => { if (handle !== next) handle.axis = null; }));
    hovered = next;
    refreshHandles();
    invalidate();
  }
  function startHandle(event) {
    if (event.button !== 0 || !event.isPrimary) {
      if (!dragged) { hovered = null; refreshHandles(); }
      return;
    }
    hoverHandle(event);
    if (hovered) controls.enabled = false;
  }
  function leaveHandle() {
    if (!dragged) { hovered = null; refreshHandles(); invalidate(); }
  }
  function cancelHandle() {
    dragged?.pointerUp({ button: 0 });
    hovered = null;
    controls.enabled = !loading;
    refreshHandles();
    invalidate();
  }
  canvas.addEventListener('pointermove', hoverHandle, true);
  canvas.addEventListener('pointerdown', startHandle, true);
  canvas.addEventListener('pointerleave', leaveHandle);
  canvas.addEventListener('pointercancel', cancelHandle);
  window.addEventListener('blur', cancelHandle);
  setHandleMode('mixed');
  camera.layers.enable(1);
  function invalidate() {
    if (immersive) return;
    if (!frame) frame = requestAnimationFrame(render);
  }
  function render(now) {
    frame = 0;
    if (!loading) controls.update();
    tick?.();
    renderer.render(scene, camera);
    if (tick) invalidate();
  }
  controls.addEventListener('change', invalidate);

  function resize() {
    if (renderer.xr.isPresenting) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    renderer.setPixelRatio(immersive ? 1 : Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (viewInsets) camera.setViewOffset(width, height, (viewInsets.right - viewInsets.left) / 2, 0, width, height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    invalidate();
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);

  let cameraTransition;
  function cancelCameraTransition() {
    if (!cameraTransition) return;
    cancelAnimationFrame(cameraTransition.frame);
    cameraTransition.finish(); cameraTransition = null;
  }
  function setCamera(config) {
    cancelCameraTransition();
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    camera.position.fromArray(config.position);
    controls.target.fromArray(config.target);
    controls.update();
    controls.enableDamping = damping;
    invalidate();
  }
  function transitionCamera(config) {
    cancelCameraTransition();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setCamera(config); return Promise.resolve(); }
    const position = camera.position.clone(), target = controls.target.clone(), endPosition = new THREE.Vector3().fromArray(config.position), endTarget = new THREE.Vector3().fromArray(config.target);
    const started = performance.now(), damping = controls.enableDamping;
    controls.enableDamping = false; controls.enabled = false; controls.update();
    return new Promise((resolve) => {
      const task = { frame: 0, finish() { controls.enableDamping = damping; controls.enabled = !loading; resolve(); } };
      cameraTransition = task;
      function step() {
        const t = Math.min(1, (performance.now() - started) / 440), blend = t * t * (3 - 2 * t);
        camera.position.lerpVectors(position, endPosition, blend); controls.target.lerpVectors(target, endTarget, blend);
        controls.update(); invalidate();
        if (t < 1) task.frame = requestAnimationFrame(step);
        else { cameraTransition = null; task.finish(); }
      }
      task.frame = requestAnimationFrame(step);
    });
  }

  function setModel(model, { frameCamera = true } = {}) {
    if (active === model) { update(); return; }
    if (active) active.removeFromParent();
    active = model;
    teleopRuler.setSurface(active);
    if (active) {
      scene.add(active);
      if (frameCamera) {
        const bounds = new THREE.Box3().setFromObject(active);
        const center = bounds.getCenter(new THREE.Vector3());
        const radius = bounds.getSize(new THREE.Vector3()).length() / 2;
        controls.target.copy(center);
        camera.position.copy(center).add(new THREE.Vector3(1, 0.65, 1.15).normalize().multiplyScalar(radius * 3.1));
        controls.update();
      }
    }
    refreshHandles();
    renderer.shadowMap.needsUpdate = true;
    invalidate();
  }

  function setHandles(enabled, targets, callback, mask = [true, true]) {
    handleMask = mask;
    if (!enabled && !handlesEnabled) return;
    handlesEnabled = enabled;
    if (!enabled && dragged) cancelHandle();
    onTarget = callback;
    handles.forEach(({ target, transforms }, side) => {
      if (enabled && targets?.[side] && mask[side] && !transforms.some(({ handle }) => handle.dragging)) {
        const pose = targets[side];
        handleMatrix.set(...pose.flat()).premultiply(basis).multiply(inverseBasis);
        if (!target.matrix.equals(handleMatrix)) {
          handleMatrix.decompose(target.position, target.quaternion, target.scale);
          target.updateMatrixWorld();
        }
      }
    });
    refreshHandles();
    invalidate();
  }

  function setHandleMode(mode) {
    if (dragged) cancelHandle();
    handleMode = mode;
    hovered = null;
    handles.forEach(({ transforms }) => transforms.forEach(({ handle, mode: operation, resize }) => {
      resize(operation === 'translate' ? 0.72 : 0.46);
      handle.showXY = handle.showYZ = handle.showXZ = operation === 'rotate' || mode !== 'mixed';
      handle.showE = mode === 'rotate';
      handle.showXYZE = true;
    }));
    refreshHandles();
    invalidate();
  }

  function update() {
    renderer.shadowMap.needsUpdate = true;
    invalidate();
  }

  function setTick(callback) { tick = callback; invalidate(); }

  function setLoading(value) {
    canvas.setAttribute('aria-busy', String(value));
    loading = value;
    if (value) cancelHandle();
    controls.enabled = !immersive && !value;
    refreshHandles();
    invalidate();
  }

  function dispose() {
    cancelCameraTransition();
    cancelAnimationFrame(frame);
    canvas.removeEventListener('pointermove', hoverHandle, true);
    canvas.removeEventListener('pointerdown', startHandle, true);
    canvas.removeEventListener('pointerleave', leaveHandle);
    canvas.removeEventListener('pointercancel', cancelHandle);
    window.removeEventListener('blur', cancelHandle);
    resizeObserver.disconnect();
    controls.dispose();
    handles.forEach(({ transforms }) => transforms.forEach(({ handle }) => handle.dispose()));
    environment.dispose();
    reflection.dispose();
    teleopRuler.dispose();
    disposeScene(scene);
    key.shadow.dispose();
    renderer.dispose();
  }

  return { setModel, setCamera, transitionCamera, setHandles, setHandleMode, setLoading, setTick, update, invalidate, scene, camera, renderer, controls, dispose, setTeleopScale(value, active) { teleopRuler.setScale(value); teleopRuler.setActive(active); invalidate(); }, setViewInsets(value) { viewInsets = value; resize(); } };
}

function createHandleStyle(handle) {
  const gizmo = handle.getHelper().getObjectByProperty('isTransformControlsGizmo', true);
  const shapes = [...gizmo.gizmo[handle.mode].children, ...gizmo.picker[handle.mode].children]
    .filter(({ geometry }) => ['CylinderGeometry', 'TorusGeometry', 'OctahedronGeometry'].includes(geometry.type))
    .map(({ geometry, name }) => {
      const axis = 'XYZ'.indexOf(name);
      let anchor = 0;
      if (geometry.type === 'CylinderGeometry' && geometry.parameters.height === 0.1) {
        geometry.computeBoundingBox();
        anchor = Math.sign(geometry.boundingBox.min.getComponent(axis) + geometry.boundingBox.max.getComponent(axis)) * 0.5;
      }
      return { geometry, source: geometry.attributes.position.array.slice(), axis, anchor };
    });
  return (size) => {
    handle.setSize(size);
    const thickness = 0.6 / size;
    for (const { geometry, source, axis, anchor } of shapes) {
      const position = geometry.attributes.position;
      for (let i = 0; i < source.length; i += 3) {
        if (geometry.type === 'TorusGeometry') {
          const normal = axis < 0 ? 2 : axis;
          const radial = Math.hypot(source[i + (normal + 1) % 3], source[i + (normal + 2) % 3]);
          for (let j = 0; j < 3; j++) {
            const center = j === normal ? 0 : source[i + j] * geometry.parameters.radius / radial;
            position.array[i + j] = center + (source[i + j] - center) * thickness;
          }
        } else {
          for (let j = 0; j < 3; j++) {
            const value = source[i + j];
            position.array[i + j] = geometry.type !== 'CylinderGeometry' || j !== axis ? value * thickness : anchor ? anchor + (value - anchor) * thickness : value;
          }
        }
      }
      position.needsUpdate = true;
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
  };
}


const matrix = new Matrix4();
const inverse = new Matrix4();
const position = new Vector3();
const quaternion = new Quaternion();
const visualExtensions = import.meta.glob('./scenes/*/visual.js');

export async function loadModel(key, downloads, progress = () => {}) {
  const keys = modelResources(key);
  const bytes = await downloads.load(keys);
  progress('active');
  const urls = new Map();
  let scene;
  try {
    keys.forEach((name, index) => urls.set(new URL(name, self.location.origin + import.meta.env.BASE_URL).href, URL.createObjectURL(new Blob([bytes[index]]))));
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => urls.get(new URL(url, self.location.origin).href) || url);
    ({ scene } = await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(new TextDecoder().decode(bytes[0]), new URL('.', manifest[keys[0]].url).href));
  } finally {
    urls.forEach((url) => URL.revokeObjectURL(url));
    downloads.release(keys);
  }
  scene.updateMatrixWorld(true);
  const extension = visualExtensions[`./scenes/${key}/visual.js`];
  const updateVisual = extension ? (await extension()).initialize(scene) : null;
  const bodies = [];
  const skins = [];
  const groups = new Map();
  scene.traverse((object) => {
    const body = /^body_(\d+)$/.exec(object.name);
    const skin = /^skin_(\d+)$/.exec(object.name);
    if (body) { bodies[Number(body[1])] = object; object.matrixAutoUpdate = false; }
    if (skin && object.isMesh) { skins[Number(skin[1])] = object; object.frustumCulled = false; }
    if (!object.isMesh) return;
    object.castShadow = true;
    object.receiveShadow = true;
    if (skin || object.geometry.attributes.position.count > 40000) return;
    const key = `${object.geometry.uuid}:${object.material.uuid}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(object);
  });
  const batches = [];
  const hidden = new Set(), hiddenMatrix = new Matrix4().makeScale(0, 0, 0);
  const root = scene.getObjectByName('mujoco');
  for (const meshes of groups.values()) {
    if (meshes.length < 3) continue;
    const instances = new InstancedMesh(meshes[0].geometry, meshes[0].material, meshes.length);
    instances.instanceMatrix.setUsage(DynamicDrawUsage);
    instances.castShadow = true;
    instances.receiveShadow = true;
    instances.frustumCulled = false;
    root.add(instances);
    for (const mesh of meshes) mesh.visible = false;
    batches.push({ instances, meshes, hidden: [] });
  }
  let fieldMesh;
  function update(snapshot) {
    updateVisual?.(snapshot);
    const poses = snapshot.poses;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (!body) continue;
      const offset = i * 7;
      body.position.fromArray(poses, offset);
      body.quaternion.set(poses[offset + 4], poses[offset + 5], poses[offset + 6], poses[offset + 3]);
      body.updateMatrix();
    }
    if (snapshot.skins) snapshot.skins.forEach((vertices, index) => {
      const mesh = skins[index];
      if (!mesh) return;
      mesh.geometry.attributes.position.array.set(vertices);
      mesh.geometry.attributes.position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    });
    if (snapshot.field) {
      const mesh = fieldMesh ??= scene.getObjectByName(`geom_${snapshot.field.geom}`);
      if (mesh?.geometry) {
        const attribute = mesh.geometry.attributes.position;
        for (let i = 0; i < snapshot.field.values.length; i++) attribute.setZ(i, snapshot.field.values[i] * 0.1);
        attribute.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      }
    }
    scene.updateMatrixWorld(true);
    inverse.copy(root.matrixWorld).invert();
    for (const { instances, meshes, hidden } of batches) {
      for (let i = 0; i < meshes.length; i++) instances.setMatrixAt(i, hidden[i] ? hiddenMatrix : matrix.multiplyMatrices(inverse, meshes[i].matrixWorld));
      instances.instanceMatrix.needsUpdate = true;
    }
  }
  const initial = new Float32Array(bodies.length * 7);
  bodies.forEach((body, i) => {
    position.copy(body.position);
    quaternion.copy(body.quaternion);
    initial.set([position.x, position.y, position.z, quaternion.w, quaternion.x, quaternion.y, quaternion.z], i * 7);
  });
  update({ poses: initial });
  function setBodyVisibility(names, visible) {
    for (const body of bodies) if (body && names.includes(body.userData.name)) {
      body.visible = visible;
      if (visible) hidden.delete(body); else hidden.add(body);
    }
    for (const batch of batches) batch.hidden = batch.meshes.map((mesh) => {
      for (let parent = mesh; parent; parent = parent.parent) if (hidden.has(parent)) return true;
      return false;
    });
    for (const batch of batches) for (let i = 0; i < batch.meshes.length; i++) {
      batch.instances.setMatrixAt(i, batch.hidden[i] ? hiddenMatrix : matrix.multiplyMatrices(inverse, batch.meshes[i].matrixWorld));
      batch.instances.instanceMatrix.needsUpdate = true;
    }
  }
  progress('done');
  return { scene, update, bodies, skins, setBodyVisibility, reset: () => update({ poses: initial }), dispose: () => disposeScene(scene) };

}

export function disposeScene(scene) {
  const resources = new Set();
  scene.traverse((object) => {
    if (object.isInstancedMesh) object.dispose();
    if (object.geometry) resources.add(object.geometry);
    for (const material of [].concat(object.material || [])) {
      resources.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
    }
  });
  for (const resource of resources) {
    resource.source?.data?.close?.();
    resource.dispose();
  }
}
