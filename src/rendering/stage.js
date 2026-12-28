import { drawing } from '../sandbox/drawing.js';
import { sharedDrawing } from './shared.js';
import { visualInstance, sharedImage } from './templates.js';
import { sans } from '../ui/typography.js';
import { motion } from '../ui/lite-motion.js';
import { DynamicDrawUsage, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { Downloads, manifest } from '../scenes/downloads.js';
import { scriptSources, loadSceneModule } from '../workspace/modules.js';
import { modelResources, sceneAsset } from '../scenes/resources.js';
import * as THREE from 'three';
import { SceneOrbitControls } from './scene-orbit-controls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createTeleopRuler } from './teleop-ruler.js';
import { performanceMode, observePerformanceMode } from '../ui/performance-mode.js';
import { currentTheme, holidayDecorations, observeHolidayDecorations, observeTheme } from '../ui/theme.js';
import {
  createAmbientOcclusion,
  createRenderState,
  decorationLayer,
  emissionLayer,
  overlayLayer,
} from './render-state.js';
import { winterLandscape, santaHat } from './christmas.js';
import { modelMaterials } from './materials.js';

export function createStage(
  canvas,
  { immersive = false, afterRender, onResize, openViewport, deferred = false } = {},
) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: !!openViewport,
    antialias: !immersive,
    stencil: true,
  });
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
  let studio = false,
    previewing = false;
  function setShadowSize() {
    const size = immersive ? 1024 : performanceMode || studio || previewing ? 1536 : 2048;
    key.shadow.mapSize.setScalar(size);
    key.shadow.map?.setSize(size, size);
  }
  setShadowSize();
  Object.assign(key.shadow.camera, {
    left: -2.8,
    right: 2.8,
    top: 2.8,
    bottom: -2.8,
    near: 0.5,
    far: 12,
  });
  key.shadow.normalBias = 0.006;
  key.shadow.bias = -0.0001;
  key.shadow.radius = 2;
  scene.add(key, key.target);
  const ambient = new THREE.HemisphereLight('#eeeeee', '#5b5b5b', 0.5);
  scene.add(ambient);
  const accentColor = new THREE.Color('#00b992');
  const { h, s, l } = accentColor.getHSL({}, THREE.SRGBColorSpace);
  const leftAccent = new THREE.DirectionalLight(accentColor, 2.6);
  leftAccent.position.set(-1.5, 1.8, 1);
  leftAccent.target.position.set(0.2, 1.1, 0);
  scene.add(leftAccent, leftAccent.target);
  const rightTint = new THREE.Color().setHSL(h, s / 2, l, THREE.SRGBColorSpace);
  const rightAccent = new THREE.DirectionalLight(rightTint, 2.2);
  rightAccent.position.set(1.5, 1.6, -1.8);
  rightAccent.target.position.set(0.2, 1.1, 0);
  scene.add(rightAccent, rightAccent.target);

  const tile = 206;
  const checker = new THREE.DataTexture(
    new Uint8Array([255, 255, 255, 255, tile, tile, tile, 255, tile, tile, tile, 255, 255, 255, 255, 255]),
    2,
    2,
  );
  checker.wrapS = checker.wrapT = THREE.RepeatWrapping;
  checker.repeat.set(150, 150);
  checker.generateMipmaps = true;
  checker.minFilter = THREE.NearestMipmapLinearFilter;
  checker.needsUpdate = true;
  const floorGeometry = new THREE.PlaneGeometry(120, 120);
  const floor = new THREE.Mesh(
    floorGeometry,
    new THREE.MeshStandardMaterial({
      map: checker,
      roughness: 0.92,
      metalness: 0.08,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.012;
  floor.receiveShadow = true;
  scene.add(floor);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.03, 100);
  let winter, viewport, pipeline;
  function syncDecorations() {
    const show = !!active && !viewport && holidayDecorations;
    if (show && !winter) {
      winter = winterLandscape(camera);
      winter.setTheme(currentTheme() === 'light');
      scene.add(winter.group);
    }
    if (winter) winter.group.visible = show;
    if (show) winter.place(controls.target);
  }
  const controls = new SceneOrbitControls(camera, canvas);
  controls.enabled = !immersive;
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = false;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.PAN,
    RIGHT: THREE.MOUSE.PAN,
  };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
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
  let handlesEnabled = false,
    placement;
  let wristMarkers;
  let loading = false;
  let handleMode = 'mixed',
    hovered = null,
    dragged = null;
  let frame = 0;
  let viewInsets = null;
  let zoomTarget = null,
    zoomVelocity = 0,
    zoomTime = 0;
  const zoomOffset = new THREE.Vector3();
  function cancelZoom() {
    zoomTarget = null;
    zoomVelocity = 0;
  }
  function zoomWheel(event) {
    if (!controls.enabled || !controls.enableZoom || immersive) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
    const delta =
      -Math.log(0.95) * event.deltaY * unit * (event.ctrlKey ? 10 : 1) * 0.01 * controls.zoomSpeed;
    if (motion.reduced()) {
      controls.dollyIn(Math.exp(delta));
      return;
    }
    if (zoomTarget === null) {
      zoomTarget = Math.log(controls.getDistance());
      zoomTime = performance.now();
    }
    zoomTarget = THREE.MathUtils.clamp(
      zoomTarget + delta,
      Math.log(controls.minDistance),
      Math.log(controls.maxDistance),
    );
    invalidate();
  }
  function updateZoom(now) {
    if (zoomTarget === null) return;
    const dt = Math.min(0.05, Math.max(0, (now - zoomTime) / 1000));
    zoomTime = now;
    const current = Math.log(controls.getDistance()),
      difference = current - zoomTarget;
    const decay = Math.exp(-24 * dt),
      step = (zoomVelocity + 24 * difference) * dt;
    const next = zoomTarget + (difference + step) * decay;
    zoomVelocity = (zoomVelocity - 24 * step) * decay;
    zoomOffset.subVectors(camera.position, controls.target).multiplyScalar(Math.exp(next - current));
    camera.position.copy(controls.target).add(zoomOffset);
    if (Math.abs(next - zoomTarget) < 0.00001 && Math.abs(zoomVelocity) < 0.0001) cancelZoom();
    else invalidate();
  }
  canvas.addEventListener('wheel', zoomWheel, { capture: true, passive: false });
  const basis = new THREE.Matrix4().makeRotationX(-Math.PI / 2),
    inverseBasis = basis.clone().invert(),
    handleMatrix = new THREE.Matrix4();
  const cameraToWorld = new Quaternion().setFromRotationMatrix(inverseBasis),
    viewBasis = cameraToWorld.clone();
  const stationToWorld = new Matrix4(),
    worldToStation = new Matrix4();
  const offset = new Vector3(),
    rotation = new Quaternion(),
    unit = new Vector3(1, 1, 1);
  function updateTeleopFrame(poses, { base, ikOrigin }) {
    if (ikOrigin) {
      const i = base * 7;
      rotation.set(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 3]).normalize();
      offset.fromArray(ikOrigin).negate().applyQuaternion(rotation);
      offset.x += poses[i];
      offset.y += poses[i + 1];
      offset.z += poses[i + 2];
      stationToWorld.compose(offset, rotation, unit);
    } else stationToWorld.identity();
    worldToStation.copy(stationToWorld).invert();
    viewBasis.setFromRotationMatrix(worldToStation).multiply(cameraToWorld);
    return worldToStation;
  }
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
      helper.traverse((object) => object.layers.set(overlayLayer));
      handle.getRaycaster().layers.enable(overlayLayer);
      handle.addEventListener('dragging-changed', ({ value }) => {
        dragged = value ? handle : null;
        controls.enabled = !value && !loading;
        refreshHandles();
      });
      handle.addEventListener('change', invalidate);
      handle.addEventListener('objectChange', () => {
        target.updateMatrixWorld();
        if (placement) {
          placement.change();
          return;
        }
        handleMatrix.copy(worldToStation).multiply(inverseBasis).multiply(target.matrixWorld).multiply(basis);
        const e = handleMatrix.elements;
        onTarget?.(side, [
          [e[0], e[4], e[8], e[12]],
          [e[1], e[5], e[9], e[13]],
          [e[2], e[6], e[10], e[14]],
          [0, 0, 0, 1],
        ]);
        invalidate();
      });
      return { handle, helper, mode, resize: createHandleStyle(handle) };
    });
    return { target, transforms };
  });
  const projected = new THREE.Vector3();
  let handlesVisible = false;
  function refreshHandles() {
    handlesVisible = false;
    handles.forEach(({ transforms }, side) =>
      transforms.forEach(({ handle, helper, mode }) => {
        helper.visible =
          !loading &&
          !!active &&
          (placement
            ? side === 0 && placement.mode === mode
            : handlesEnabled && (handleMode === 'mixed' || handleMode === mode)) &&
          (!dragged || dragged === handle);
        if (helper.visible && !helper.parent) scene.add(helper);
        else if (!helper.visible && helper.parent) helper.removeFromParent();
        handle.enabled = helper.visible && (dragged === handle || hovered === handle);
        handlesVisible ||= helper.visible;
      }),
    );
  }
  function hoverHandle(event) {
    if (!handlesVisible || dragged || (event.type === 'pointermove' && event.buttons)) return;
    const box = canvas.getBoundingClientRect();
    const pointer = {
      x: ((event.clientX - box.left) / box.width) * 2 - 1,
      y: 1 - ((event.clientY - box.top) / box.height) * 2,
      button: event.button,
    };
    const hoveredAxis = hovered?.axis;
    let next = null,
      distance = Infinity;
    handles.forEach(({ target, transforms }) => {
      target.getWorldPosition(projected).project(camera);
      const d = Math.hypot(projected.x - pointer.x, projected.y - pointer.y);
      transforms.forEach(({ handle, helper }) => {
        handle.axis = null;
        if (!helper.visible) return;
        helper.updateMatrixWorld(true);
        handle.pointerHover(pointer);
        if (handle.axis && d < distance) {
          next = handle;
          distance = d;
        }
      });
    });
    handles.forEach(({ transforms }) =>
      transforms.forEach(({ handle }) => {
        if (handle !== next) handle.axis = null;
      }),
    );
    const changed = hovered !== next || hoveredAxis !== next?.axis;
    hovered = next;
    if (changed) {
      refreshHandles();
      invalidate();
    }
  }
  function startHandle(event) {
    if (event.button !== 0 || !event.isPrimary) {
      if (!dragged) {
        hovered = null;
        refreshHandles();
      }
      return;
    }
    cancelZoom();
    hoverHandle(event);
    if (hovered) controls.enabled = false;
  }
  function leaveHandle() {
    if (!dragged && hovered) {
      hovered = null;
      refreshHandles();
      invalidate();
    }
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
  camera.layers.enable(overlayLayer);
  camera.layers.enable(decorationLayer);
  camera.layers.enable(emissionLayer);
  const lights = [key, ambient, leftAccent, rightAccent];
  for (const light of lights) {
    light.layers.enable(overlayLayer);
    light.layers.enable(decorationLayer);
  }
  const renderState = createRenderState(scene, camera);
  let occlusion = immersive || performanceMode ? null : createAmbientOcclusion(renderer, scene, camera);
  let shadowRevision = -1,
    snowFrame;
  const viewports = new WeakMap();
  let overlayVisible = true;
  function drawOverlay(revision) {
    viewport.view(camera, controls, viewInsets, pixelRatioLimit, previewing);
    if (!(revision.overlays & (1 << overlayLayer))) {
      if (overlayVisible) {
        renderer.setClearColor(0, 0);
        renderer.clear();
      }
      overlayVisible = false;
      return;
    }
    overlayVisible = true;
    renderer.setClearColor(0, 0);
    const background = scene.background,
      mask = camera.layers.mask;
    try {
      scene.background = null;
      camera.layers.set(overlayLayer);
      renderer.shadowMap.needsUpdate = false;
      renderer.render(scene, camera);
    } finally {
      scene.background = background;
      camera.layers.mask = mask;
    }
  }
  function renderFrame() {
    if (winter?.group.visible) winter.updateVisibility();
    // Private scenes draw their own shadows and AO. Wrist previews still need scene revisions.
    const revision = renderState.update(!!viewport && !previewing);
    renderer.shadowMap.needsUpdate = revision.scene !== shadowRevision;
    const autoUpdate = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    try {
      const draw = () => {
        if (viewport) drawOverlay(revision);
        else if (active && occlusion && !studio && !previewing) occlusion.render(revision);
        else renderer.render(scene, camera);
      };
      if (pipeline) pipeline(draw);
      else draw();
      shadowRevision = revision.scene;
      if (!renderer.getRenderTarget()) afterRender?.(revision);
    } finally {
      scene.matrixWorldAutoUpdate = autoUpdate;
    }
  }
  function invalidate() {
    if (immersive || deferred) return;
    if (!frame) frame = requestAnimationFrame(render);
  }
  function render(now) {
    frame = 0;
    if (!loading) {
      updateZoom(now);
      controls.update();
      if (controls.rebound) invalidate();
    }
    tick?.();
    renderFrame();
    clearTimeout(snowFrame);
    if (winter?.group.visible && !loading && !motion.reduced())
      snowFrame = setTimeout(invalidate, performanceMode ? 65 : 40);
  }
  controls.addEventListener('change', invalidate);

  let viewportWidth = 0,
    viewportHeight = 0,
    pixelRatioLimit = Infinity;
  function applyViewInsets() {
    if (!viewportWidth || !viewportHeight || renderer.xr.isPresenting) return;
    camera.aspect = viewportWidth / viewportHeight;
    camera.zoom = viewInsets?.zoom ?? 1;
    if (viewInsets)
      camera.setViewOffset(
        viewportWidth,
        viewportHeight,
        ((viewInsets.right || 0) - (viewInsets.left || 0)) / 2,
        ((viewInsets.bottom || 0) - (viewInsets.top || 0)) / 2,
        viewportWidth,
        viewportHeight,
      );
    else camera.clearViewOffset();
    camera.dispatchEvent({ type: 'projectionchange' });
    invalidate();
  }
  function setViewInsets(value) {
    if (['left', 'right', 'top', 'bottom', 'zoom'].every((key) => viewInsets?.[key] === value?.[key])) return;
    viewInsets = value;
    applyViewInsets();
  }
  function resize() {
    if (renderer.xr.isPresenting) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const pixels = width * height;
    const maxRatio =
      performanceMode || previewing
        ? Math.min(1.75, Math.sqrt(1_100_000 / pixels))
        : studio
          ? Math.sqrt(2_073_600 / pixels)
          : Infinity;
    const ratio = immersive ? 1 : Math.min(window.devicePixelRatio, maxRatio, pixelRatioLimit);
    if (width !== viewportWidth || height !== viewportHeight || ratio !== renderer.getPixelRatio()) {
      renderer.setDrawingBufferSize(width, height, ratio);
      viewportWidth = width;
      viewportHeight = height;
    }
    occlusion?.resize(canvas.width, canvas.height);
    applyViewInsets();
    onResize?.();
  }
  const unobservePerformance =
    !immersive &&
    observePerformanceMode((enabled) => {
      setShadowSize();
      occlusion?.dispose();
      occlusion = enabled ? null : createAmbientOcclusion(renderer, scene, camera);
      occlusion?.setTheme(currentTheme());
      renderState.invalidate();
      resize();
    });
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);

  let cameraTransition;
  function cancelCameraTransition() {
    if (!cameraTransition) return;
    cancelAnimationFrame(cameraTransition.frame);
    cameraTransition.finish();
    cameraTransition = null;
  }
  function setCamera(config) {
    cancelCameraTransition();
    cancelZoom();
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
    cancelZoom();
    if (motion.reduced()) {
      setCamera(config);
      return Promise.resolve();
    }
    const position = camera.position.clone(),
      target = controls.target.clone(),
      endPosition = new THREE.Vector3().fromArray(config.position),
      endTarget = new THREE.Vector3().fromArray(config.target);
    const started = performance.now(),
      damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.enabled = false;
    controls.update();
    return new Promise((resolve) => {
      const task = {
        frame: 0,
        finish() {
          controls.enableDamping = damping;
          controls.enabled = !loading;
          resolve();
        },
      };
      cameraTransition = task;
      function step() {
        const t = Math.min(1, (performance.now() - started) / 440),
          blend = t * t * (3 - 2 * t);
        camera.position.lerpVectors(position, endPosition, blend);
        controls.target.lerpVectors(target, endTarget, blend);
        controls.update();
        invalidate();
        if (t < 1) task.frame = requestAnimationFrame(step);
        else {
          cameraTransition = null;
          task.finish();
        }
      }
      task.frame = requestAnimationFrame(step);
    });
  }

  function setPreviewing(enabled) {
    if (previewing === enabled) return;
    previewing = enabled;
    setShadowSize();
    renderState.invalidate();
    resize();
  }

  function setModel(model, { frameCamera = true, studio: nextStudio = false } = {}) {
    if (model && studio !== nextStudio) {
      studio = nextStudio;
      setShadowSize();
      resize();
    }
    if (active === model) {
      update();
      return;
    }
    setPreviewing(false);
    if (active) active.removeFromParent();
    viewport?.show(false);
    viewport = viewports.get(model);
    overlayVisible = true;
    active = model;
    teleopRuler.setSurface(active);
    if (active) {
      scene.add(active);
      if (frameCamera) {
        const bounds = new THREE.Box3().setFromObject(active);
        const center = bounds.getCenter(new THREE.Vector3());
        const radius = bounds.getSize(new THREE.Vector3()).length() / 2;
        controls.target.copy(center);
        camera.position
          .copy(center)
          .add(new THREE.Vector3(1, 0.65, 1.15).normalize().multiplyScalar(radius * 3.1));
        controls.update();
      }
    }
    syncDecorations();
    refreshHandles();
    renderer.shadowMap.needsUpdate = true;
    invalidate();
  }

  function editPlacement({ position, quaternion, camera: lens, freeRotation, change }) {
    setHandles(false);
    cancelHandle();
    const { target, transforms } = handles[0];
    const orientation = new Quaternion().setFromRotationMatrix(basis);
    placement = {
      change() {
        if (placement.mode === 'translate') position.copy(target.position).applyMatrix4(inverseBasis);
        else quaternion.copy(target.quaternion).premultiply(cameraToWorld).normalize();
        change();
      },
    };
    function mode(value) {
      cancelHandle();
      placement.mode = value;
      target.position.copy(position).applyMatrix4(basis);
      target.quaternion.copy(orientation);
      if (value === 'rotate') target.quaternion.multiply(quaternion);
      target.updateMatrixWorld();
      for (const { handle, mode, resize } of transforms) {
        const translate = mode === 'translate';
        handle.showX = handle.showY = translate || lens || !!freeRotation;
        handle.showZ = translate || !lens;
        handle.showXY = handle.showYZ = handle.showXZ = translate;
        handle.showE = handle.showXYZE = false;
        resize(translate ? 0.76 : 0.64);
      }
      refreshHandles();
      invalidate();
    }
    return {
      mode,
      dispose() {
        cancelHandle();
        placement = null;
        for (const { handle } of transforms) handle.showX = handle.showY = handle.showZ = true;
        setHandleMode(handleMode);
      },
    };
  }

  function showWristMarkers(bodies, { wrists, render_bodies }) {
    if (placement) return;
    if (handlesEnabled) setHandles(false);
    wristMarkers ??= [
      createWristMarker('L', '#2474df', '#12388c'),
      createWristMarker('R', '#e5601a', '#962b08'),
    ];
    const size = (2 * 34) / (Math.max(1, viewportHeight) * camera.projectionMatrix.elements[5]);
    wristMarkers.forEach((marker, side) => {
      const body = wrists[side];
      const link = bodies instanceof Map ? bodies.get(body) : bodies[render_bodies?.[body] ?? body];
      if (!link) return marker.removeFromParent();
      link.getWorldPosition(marker.position);
      marker.scale.setScalar(size);
      if (!marker.parent) scene.add(marker);
    });
    invalidate();
  }

  function setHandles(enabled, targets, callback) {
    if (placement) return;
    if (wristMarkers?.[0].parent) {
      wristMarkers.forEach((marker) => marker.removeFromParent());
      invalidate();
    }
    if (!enabled && !handlesEnabled) return;
    handlesEnabled = enabled;
    if (!enabled && dragged) cancelHandle();
    onTarget = callback;
    handles.forEach(({ target, transforms }, side) => {
      if (enabled && targets?.[side] && !transforms.some(({ handle }) => handle.dragging)) {
        const pose = targets[side];
        handleMatrix
          .set(...pose.flat())
          .premultiply(stationToWorld)
          .premultiply(basis)
          .multiply(inverseBasis);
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
    if (placement) return;
    if (dragged) cancelHandle();
    handleMode = mode;
    hovered = null;
    handles.forEach(({ transforms }) =>
      transforms.forEach(({ handle, mode: operation, resize }) => {
        resize(operation === 'translate' ? 0.72 : 0.46);
        handle.showXY = handle.showYZ = handle.showXZ = operation === 'rotate' || mode !== 'mixed';
        handle.showE = mode === 'rotate';
        handle.showXYZE = true;
      }),
    );
    refreshHandles();
    invalidate();
  }

  function update() {
    if (immersive) renderer.shadowMap.needsUpdate = true;
    invalidate();
  }

  function setTick(callback) {
    tick = callback;
    invalidate();
  }

  function setPixelRatioLimit(value) {
    if (pixelRatioLimit === value) return;
    pixelRatioLimit = value;
    resize();
  }

  function setLoading(value) {
    canvas.setAttribute('aria-busy', String(value));
    loading = value;
    if (value) {
      cancelZoom();
      cancelHandle();
    }
    controls.enabled = !immersive && !value;
    refreshHandles();
    invalidate();
  }

  function dispose() {
    unobserveTheme();
    unobserveDecorations();
    if (unobservePerformance) unobservePerformance();
    occlusion?.dispose();
    renderState.dispose();
    cancelCameraTransition();
    cancelAnimationFrame(frame);
    clearTimeout(snowFrame);
    canvas.removeEventListener('wheel', zoomWheel, true);
    canvas.removeEventListener('pointermove', hoverHandle, true);
    canvas.removeEventListener('pointerdown', startHandle, true);
    canvas.removeEventListener('pointerleave', leaveHandle);
    canvas.removeEventListener('pointercancel', cancelHandle);
    window.removeEventListener('blur', cancelHandle);
    resizeObserver.disconnect();
    controls.dispose();
    handles.forEach(({ transforms }) => transforms.forEach(({ handle }) => handle.dispose()));
    environment.dispose();
    teleopRuler.dispose();
    wristMarkers?.forEach((marker) => {
      marker.removeFromParent();
      marker.material.map.dispose();
      marker.material.dispose();
    });
    disposeScene(scene);
    key.shadow.dispose();
    renderer.dispose();
  }

  const unobserveDecorations = observeHolidayDecorations(() => {
    syncDecorations();
    invalidate();
  });
  function setLighting(light) {
    scene.background.set(light ? '#d5dddc' : '#191a1d');
    scene.fog.color.copy(scene.background);
    floor.material.color.set(light ? '#727d7c' : '#26272a');
    scene.environmentIntensity = light ? 0.45 : 0.3;
    key.color.set(light ? '#ffffff' : '#f4f6f5');
    key.intensity = light ? 1.55 : 1.4;
    ambient.color.set(light ? '#ffffff' : '#eeeeee');
    ambient.groundColor.set(light ? '#929a99' : '#5b5b5b');
    ambient.intensity = light ? 0.75 : 0.65;
    leftAccent.color.set(light ? '#ffffff' : '#00b992');
    rightAccent.color.copy(light ? leftAccent.color : rightTint);
    leftAccent.intensity = light ? 0.4 : 1.5;
    rightAccent.intensity = light ? 0.3 : 1.2;
  }

  function withCameraScene(render) {
    const target = renderer.getRenderTarget();
    const background = scene.background;
    const dark = currentTheme() === 'dark';
    const hidden = [];
    scene.traverseVisible((object) => {
      if (
        object.isReflector ||
        object.layers.mask === 1 << overlayLayer ||
        object.layers.mask === 1 << decorationLayer
      ) {
        hidden.push(object);
        object.visible = false;
      }
    });
    try {
      if (dark) setLighting(true);
      return render();
    } finally {
      scene.background = background;
      if (dark) setLighting(false);
      for (const object of hidden) object.visible = true;
      renderer.setRenderTarget(target);
    }
  }

  const unobserveTheme = observeTheme((theme) => {
    const light = theme === 'light';
    setLighting(light);
    canvas.parentElement?.style.setProperty('--scene-sky', '#' + scene.background.getHexString());
    winter?.setTheme(light);
    teleopRuler.setTheme(theme);
    occlusion?.setTheme(theme);
    renderState.invalidate();
    renderer.shadowMap.needsUpdate = true;
    invalidate();
  });
  return {
    get viewport() {
      return viewport;
    },
    async present() {
      const current = viewport;
      if (!current) {
        deferred = false;
        renderFrame();
        return;
      }
      current.view(camera, controls, viewInsets, pixelRatioLimit, previewing);
      await current.call('present');
      if (current === viewport) current.show(true);
    },
    screenshot() {
      if (viewport) return viewport.call('screenshot');
      renderFrame();
      return createImageBitmap(canvas);
    },
    async loadModel(key, downloads, progress, project, sceneId) {
      const files = project?.extension?.files;
      const remote = files && openViewport?.(canvas.parentElement, key, project, files);
      const context = {
        renderer,
        scene,
        camera,
        controls,
        setRender: (draw) => {
          pipeline = draw;
        },
      };
      try {
        const model = await loadModel(
          key,
          downloads,
          progress,
          invalidate,
          project,
          sceneId,
          context,
          remote,
        );
        if (remote) {
          try {
            await remote.loaded;
            remote.view(camera, controls, viewInsets, pixelRatioLimit, previewing);
            viewports.set(model.scene, remote);
          } catch (error) {
            model.dispose();
            throw error;
          }
        }
        return model;
      } catch (error) {
        remote?.dispose();
        throw error;
      }
    },
    setModel,
    setPreviewing,
    setCamera,
    transitionCamera,
    updateTeleopFrame,
    setHandles,
    editPlacement,
    get viewInsets() {
      return viewInsets ?? {};
    },
    showWristMarkers,
    setHandleMode,
    setLoading,
    setTick,
    setPixelRatioLimit,
    update,
    invalidate,
    renderFrame,
    withCameraScene,
    scene,
    camera,
    renderer,
    controls,
    dispose,
    viewRotation(result) {
      return result.copy(camera.quaternion).premultiply(viewBasis);
    },
    setTeleopScale(value, active) {
      teleopRuler.setScale(value);
      teleopRuler.setActive(active);
      invalidate();
    },
    setViewInsets,
  };
}

function createWristMarker(letter, color, shade) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const ball = ctx.createRadialGradient(42, 28, 1, 64, 64, 58);
  ball.addColorStop(0, '#ffffff');
  ball.addColorStop(0.38, color);
  ball.addColorStop(1, shade);
  ctx.beginPath();
  ctx.arc(64, 64, 57, 0, 2 * Math.PI);
  ctx.fillStyle = ball;
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = ctx.fillStyle = '#fff';
  ctx.stroke();
  ctx.font = `bold 76px ${sans}`;
  ctx.textAlign = 'center';
  ctx.fillText(letter, 64, 92);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const marker = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map,
      sizeAttenuation: false,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  marker.name = `wrist-${letter}`;
  marker.layers.set(overlayLayer);
  marker.renderOrder = 1000;
  return marker;
}

function createHandleStyle(handle) {
  const gizmo = handle.getHelper().getObjectByProperty('isTransformControlsGizmo', true);
  const shapes = [...gizmo.gizmo[handle.mode].children, ...gizmo.picker[handle.mode].children]
    .filter(({ geometry }) =>
      ['CylinderGeometry', 'TorusGeometry', 'OctahedronGeometry'].includes(geometry.type),
    )
    .map(({ geometry, name }) => {
      const axis = 'XYZ'.indexOf(name);
      let anchor = 0;
      if (geometry.type === 'CylinderGeometry' && geometry.parameters.height === 0.1) {
        geometry.computeBoundingBox();
        anchor =
          Math.sign(
            geometry.boundingBox.min.getComponent(axis) + geometry.boundingBox.max.getComponent(axis),
          ) * 0.5;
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
          const radial = Math.hypot(source[i + ((normal + 1) % 3)], source[i + ((normal + 2) % 3)]);
          for (let j = 0; j < 3; j++) {
            const center = j === normal ? 0 : (source[i + j] * geometry.parameters.radius) / radial;
            position.array[i + j] = center + (source[i + j] - center) * thickness;
          }
        } else {
          for (let j = 0; j < 3; j++) {
            const value = source[i + j];
            position.array[i + j] =
              geometry.type !== 'CylinderGeometry' || j !== axis
                ? value * thickness
                : anchor
                  ? anchor + (value - anchor) * thickness
                  : value;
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

async function simplifyRobot(originals) {
  const geometries = new Map(originals);
  const { MeshoptSimplifier } = await import('meshoptimizer/simplifier');
  await MeshoptSimplifier.ready;
  let start = performance.now();
  for (const [geometry, index] of geometries) {
    if (performance.now() - start > 8) {
      if (globalThis.scheduler?.yield) await scheduler.yield();
      else await new Promise((resolve) => setTimeout(resolve, 0));
      start = performance.now();
    }
    const { attributes } = geometry;
    const triangles = index.count / 3;
    const [indices] = MeshoptSimplifier.simplifyWithAttributes(
      index.array,
      attributes.position.array,
      3,
      attributes.normal.array,
      3,
      [0.01, 0.01, 0.01],
      null,
      Math.floor(triangles / 3) * 3,
      0.002,
    );
    geometries.set(geometry, new THREE.BufferAttribute(indices, 1));
  }
  return geometries;
}

async function loadModel(
  key,
  downloads,
  progress = () => {},
  invalidate = () => {},
  project,
  sceneId = key,
  context,
  viewport,
) {
  const keys = project ? [] : modelResources(key);
  async function decode() {
    const bytes = await downloads.load(keys);
    progress('active');
    const urls = new Map();
    try {
      const origin = self.location.origin === 'null' ? 'https://sandbox.invalid' : self.location.origin;
      const base = origin + import.meta.env.BASE_URL;
      const files = project?.urls ?? new Map(keys.map((name, index) => [name, bytes[index]]));
      for (const [path, data] of files)
        urls.set(
          new URL(path, project ? base : new URL('/', manifest[keys[0]].url)).href,
          URL.createObjectURL(new Blob([data])),
        );
      const manager = new THREE.LoadingManager();
      manager.setURLModifier((url) => {
        const resolved = urls.get(new URL(url, base).href);
        if (!resolved && !/^(blob|data):/.test(url)) throw Error('Missing project asset ' + url);
        return resolved ?? url;
      });
      const source = project?.gltf ?? new TextDecoder().decode(bytes[0]);
      const root = project ? base : new URL('.', manifest[keys[0]].url).href;
      return (await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(source, root)).scene;
    } finally {
      urls.forEach((url) => URL.revokeObjectURL(url));
      downloads.release(keys);
    }
  }
  // A private realm owns one live scene. A duplicate pristine template there
  // cannot be reused by the next project and only doubles its geometry memory.
  const scene = project?.private
    ? await decode()
    : await visualInstance(project?.gltf ?? key, project?.sources ?? new Map(), decode);
  scene.updateMatrixWorld(true);
  const extension = project
    ? project.extension
    : await loadSceneModule(scriptSources(sceneId), 'visual', (name) => sceneAsset(sceneId, name));
  const root = scene.getObjectByName('mujoco');
  if (!root && (extension?.initialize || extension?.shared)) throw Error('Missing mujoco root in scene.gltf');
  const bodies = [];
  let bodyIds, geomIds;
  const nodes = {
    get bodies() {
      return bodyIds;
    },
    get geoms() {
      return geomIds;
    },
    body: (id) => bodies[bodyIds?.get(id) ?? id],
    geom: (id) => scene.getObjectByName(`geom_${geomIds?.get(id) ?? id}`),
  };
  const local = extension?.initialize && !project?.private && drawing();
  const updateLocal = await extension?.initialize?.({
    ...context,
    THREE,
    root,
    nodes,
    invalidate,
    visual: local?.visual,
  });
  const skins = [];
  const groups = new Map();
  const environmentMeshes = new Set();
  const robotGeometries = new Map();
  const applyMaterial = modelMaterials(scene);
  scene.traverse((object) => {
    const body = /^body_(\d+)$/.exec(object.name);
    const skin = /^skin_(\d+)$/.exec(object.name);
    if (body) {
      bodies[Number(body[1])] = object;
      object.matrixAutoUpdate = false;
    }
    if (skin && object.isMesh) {
      skins[Number(skin[1])] = object;
      object.frustumCulled = false;
    }
    if (!object.isMesh || object.isInstancedMesh) return;
    applyMaterial(object);
    const robot = object.parent?.userData.robot;
    if (robot && !skin && object.geometry.index?.count >= 6_000 && object.geometry.attributes.normal)
      robotGeometries.set(object.geometry, object.geometry.index);
    object.castShadow = true;
    object.receiveShadow = true;
    const scenery = robot === false;
    if (scenery) environmentMeshes.add(object);
    if (skin || object.geometry.attributes.position.count > 40000) return;
    const key = `${object.geometry.uuid}:${object.material.uuid}:${scenery}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(object);
  });
  let simplified,
    previewing = false,
    disposed = false;
  async function updateDetail() {
    if (!robotGeometries.size) return;
    let indices = robotGeometries;
    if (performanceMode || previewing) {
      simplified ??= simplifyRobot(robotGeometries);
      indices = await simplified;
      if (disposed || !(performanceMode || previewing)) return;
    }
    for (const [geometry, index] of indices) {
      if (geometry.index === index) continue;
      geometry.dispose();
      geometry.setIndex(index);
    }
    invalidate?.();
  }
  if (performanceMode) await updateDetail();
  const unobserveDetail = observePerformanceMode(updateDetail);
  const batches = [];
  const hidden = new Set(),
    hiddenMatrix = new Matrix4().makeScale(0, 0, 0);
  for (const meshes of groups.values()) {
    if (meshes.length < 3) continue;
    const instances = new InstancedMesh(meshes[0].geometry, meshes[0].material, meshes.length);
    instances.instanceMatrix.setUsage(DynamicDrawUsage);
    instances.castShadow = true;
    instances.receiveShadow = true;
    instances.frustumCulled = false;
    root.add(instances);
    if (environmentMeshes.has(meshes[0])) environmentMeshes.add(instances);
    for (const mesh of meshes) mesh.visible = false;
    batches.push({ instances, meshes, hidden: [] });
  }
  const hats = [];
  const unobserveHats = observeHolidayDecorations((enabled) => {
    if (enabled && !hats.length)
      for (const body of bodies)
        if (body?.userData.name === 'head_pitch_link') {
          const hat = santaHat();
          body.add(hat);
          hats.push(hat);
        }
    for (const hat of hats) hat.visible = enabled;
  });
  const scope = { root, nodes, invalidate, refresh: updateInstances };
  const effect = await extension?.shared?.(scope);
  const apply = local && sharedDrawing(scope);
  const updateVisual = local
    ? (frame) => {
        updateLocal?.(frame);
        apply(local.flush());
      }
    : (updateLocal ?? effect?.update);
  let fieldGeom, fieldMesh;
  function update(snapshot, forceTransforms = false, visualBodies) {
    nodes.visualBodies = visualBodies;
    const drawing = viewport ? viewport.update(snapshot) : updateVisual?.(snapshot);
    const poses = snapshot.poses;
    let transformsChanged = forceTransforms || Boolean(updateVisual);
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (!body) continue;
      const id = visualBodies ? visualBodies[i] : i;
      if (id == null || id < 0) continue;
      const offset = id * 7,
        position = body.position,
        rotation = body.quaternion;
      if (offset + 6 >= poses.length) continue;
      if (
        !updateVisual &&
        position.x === poses[offset] &&
        position.y === poses[offset + 1] &&
        position.z === poses[offset + 2] &&
        rotation.w === poses[offset + 3] &&
        rotation.x === poses[offset + 4] &&
        rotation.y === poses[offset + 5] &&
        rotation.z === poses[offset + 6]
      )
        continue;
      position.fromArray(poses, offset);
      rotation.set(poses[offset + 4], poses[offset + 5], poses[offset + 6], poses[offset + 3]);
      body.updateMatrix();
      transformsChanged = true;
    }
    if (snapshot.skins)
      snapshot.skins.forEach((vertices, index) => {
        const mesh = skins[index];
        if (!mesh) return;
        const position = mesh.geometry.attributes.position;
        if (!vertices.some((value, i) => position.array[i] !== Math.fround(value))) return;
        position.array.set(vertices);
        position.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      });
    if (snapshot.field) {
      const { geom, values } = snapshot.field;
      if (fieldGeom !== geom) {
        fieldGeom = geom;
        fieldMesh = nodes.geom(geom);
      }
      if (fieldMesh?.geometry) {
        const attribute = fieldMesh.geometry.attributes.position;
        let changed = false;
        for (let i = 0; i < values.length; i++) {
          const z = Math.fround(values[i] * 0.1);
          if (attribute.getZ(i) === z) continue;
          attribute.setZ(i, z);
          changed = true;
        }
        if (changed) {
          attribute.needsUpdate = true;
          fieldMesh.geometry.computeVertexNormals();
        }
      }
    }
    if (transformsChanged) updateInstances();
    return drawing;
  }
  function updateInstances() {
    scene.updateMatrixWorld(true);
    if (!batches.length) return;
    inverse.copy(root.matrixWorld).invert();
    for (const { instances, meshes, hidden } of batches) {
      const values = instances.instanceMatrix.array;
      let changed = false;
      for (let i = 0; i < meshes.length; i++) {
        const transform = hidden[i] ? hiddenMatrix : matrix.multiplyMatrices(inverse, meshes[i].matrixWorld);
        if (!transform.elements.some((value, j) => values[i * 16 + j] !== Math.fround(value))) continue;
        instances.setMatrixAt(i, transform);
        changed = true;
      }
      if (changed) instances.instanceMatrix.needsUpdate = true;
    }
  }
  const initial = new Float32Array(bodies.length * 7);
  bodies.forEach((body, i) => {
    position.copy(body.position);
    quaternion.copy(body.quaternion);
    initial.set(
      [position.x, position.y, position.z, quaternion.w, quaternion.x, quaternion.y, quaternion.z],
      i * 7,
    );
  });
  update({ poses: initial }, true);
  const originalTransforms = new Map();
  function applyLayout(meta) {
    if (viewport && meta) {
      const { visualBodies, visualGeoms, staticGeoms } = meta;
      viewport.send('layout', { visualBodies, visualGeoms, staticGeoms });
    }
    if (!meta?.visualBodies) return;
    const byId = (values) => new Map(values.map((id, index) => [id, index]));
    bodyIds = byId(meta.visualBodies);
    geomIds = byId(meta.visualGeoms ?? []);
    fieldGeom = undefined;
    for (const body of bodies)
      if (body) {
        body.visible = true;
        hidden.delete(body);
      }
    for (const [node, original] of originalTransforms) {
      node.visible = original.visible;
      hidden.delete(node);
      node.matrix.copy(original.matrix);
      node.matrix.decompose(node.position, node.quaternion, node.scale);
    }
    originalTransforms.clear();
    for (const { index, initial, pose } of meta.staticGeoms ?? []) {
      const node = scene.getObjectByName('geom_' + index);
      if (!node) continue;
      originalTransforms.set(node, { matrix: node.matrix.clone(), visible: node.visible });
      if (!pose) {
        hidden.add(node);
        node.visible = false;
        continue;
      }
      const matrixFor = ([x, y, z, w, i, j, k]) =>
        new Matrix4().makeRotationFromQuaternion(new Quaternion(i, j, k, w)).setPosition(x, y, z);
      node.matrix
        .copy(matrixFor(pose))
        .multiply(matrixFor(initial).invert())
        .multiply(originalTransforms.get(node).matrix);
      node.matrix.decompose(node.position, node.quaternion, node.scale);
    }
    setBodyVisibility(
      bodies.flatMap((body, i) =>
        body && (body.userData.robot || !(meta.visualBodies[i] >= 0)) ? [body.userData.name] : [],
      ),
      false,
    );
  }
  function setBodyVisibility(names, visible) {
    for (const body of bodies)
      if (body && names.includes(body.userData.name)) {
        body.visible = visible;
        if (visible) hidden.delete(body);
        else hidden.add(body);
      }
    for (const batch of batches)
      batch.hidden = batch.meshes.map((mesh) => {
        for (let parent = mesh; parent; parent = parent.parent) if (hidden.has(parent)) return true;
        return false;
      });
    updateInstances();
  }
  const originals = new Map(),
    ghosts = new Map();
  let ghosted = false,
    ghostFrame,
    opacity = 1;
  function setEnvironmentGhosted(value, roots) {
    viewport?.send('ghost', value);
    if (value === ghosted && !disposed) return;
    ghosted = value;
    cancelAnimationFrame(ghostFrame);
    function translucent(original) {
      if (ghosts.has(original)) return ghosts.get(original);
      const ghost = original.clone();
      ghost.onBeforeCompile = original.onBeforeCompile;
      ghost.customProgramCacheKey = original.customProgramCacheKey;

      ghost.transparent = true;
      ghost.opacity *= opacity;
      ghosts.set(original, ghost);
      return ghost;
    }
    function dim(mesh) {
      if (!mesh.material || originals.has(mesh)) return;
      const { material, castShadow } = mesh;
      originals.set(mesh, { material, castShadow });
      mesh.material = Array.isArray(material) ? material.map(translucent) : translucent(material);
      mesh.castShadow = false;
    }
    if (value) {
      if (roots) for (const root of roots) root?.traverse(dim);
      else environmentMeshes.forEach(dim);
    }
    const start = performance.now(),
      from = opacity,
      target = value ? 0.28 : 1;
    const animate = !disposed && !motion.reduced() && ghosts.size;
    function fade(now) {
      const t = animate ? Math.min(1, Math.max(0, (now - start) / motion.panel.duration)) : 1;
      opacity = target + (from - target) * (1 - t) ** 3;
      for (const [material, ghost] of ghosts) ghost.opacity = material.opacity * opacity;
      if (t < 1) ghostFrame = requestAnimationFrame(fade);
      else if (!value) {
        for (const [mesh, original] of originals) Object.assign(mesh, original);
        for (const ghost of ghosts.values()) ghost.dispose();
        ghosts.clear();
        originals.clear();
      }
      if (!disposed) invalidate?.();
    }
    fade(start);
  }
  const templates = new Map();
  const attachments = bodies.filter((body) => body?.userData.name?.startsWith('held/'));
  const robotKey = (spec) =>
    spec.model === 'semi_lv1_lift'
      ? 'shared/lift'
      : spec.effector === 'hand'
        ? 'shared/wuji'
        : 'shared/position';
  async function prepareRobots(robots = []) {
    const keys = new Set(robots.map(robotKey));
    keys.delete(key);
    await Promise.all(
      [...keys]
        .map((id) => {
          if (!templates.has(id)) {
            const task = loadModel(id, new Downloads(() => {}))
              .then((view) => {
                if (disposed) {
                  view.dispose();
                  return;
                }
                templates.set(id, view);
                view.setPreviewing(previewing);
                return view;
              })
              .catch((error) => {
                templates.delete(id);
                throw error;
              });
            templates.set(id, task);
          }
          return templates.get(id);
        })
        .concat(viewport?.call('robots', robots)),
    );
  }
  function robotBodies(spec) {
    const id = robotKey(spec);
    const robot = id === key ? bodies : templates.get(id).bodies;
    if (spec.model === 'semi_lv1_lift') return robot;
    const base = bodies.find((body) => body?.userData.name === 'base_link');
    if (!base || key === 'shared/lift') return robot;
    return robot.map((body) => (body?.userData.name === 'base_link' ? base : body)).concat(attachments);
  }
  progress('done');
  return {
    scene,
    viewport,
    update,
    bodies,
    skins,
    prepareRobots,
    setPreviewing(enabled) {
      if (previewing === enabled) return;
      previewing = enabled;
      if (!performanceMode) void updateDetail();
      for (const view of templates.values()) view.setPreviewing?.(enabled);
    },
    robotBodies,
    syncTransforms(parts) {
      updateInstances();
      if (viewport && parts)
        viewport.send(
          'placeObject',
          parts.map((part) => {
            const id = Number(part.name.slice(5));
            return {
              id,
              extra: bodies[id] !== part,
              position: part.position.toArray(),
              quaternion: part.quaternion.toArray(),
            };
          }),
        );
    },
    applyLayout,
    setBodyVisibility,
    setEnvironmentGhosted,
    reset: () => update({ poses: initial }),
    dispose() {
      if (disposed) return;
      disposed = true;
      viewport?.dispose();
      effect?.dispose();
      unobserveDetail();
      unobserveHats();
      for (const view of templates.values()) view.dispose?.();
      templates.clear();
      setEnvironmentGhosted(false);
      disposeScene(scene);
    },
  };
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
    if (!sharedImage(resource.source?.data)) resource.source?.data?.close?.();
    resource.dispose();
  }
}
