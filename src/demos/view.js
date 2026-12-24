import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { disposeScene } from '../rendering/stage.js';
import { overlayLayer } from '../rendering/render-state.js';
import { observeTheme } from '../ui/theme.js';
export { loadControllers } from '../teleop/xr-models.js';

export function createDemoView(
  canvas,
  { body, emoji },
  data,
  stage,
  visual,
  panel,
  collapse,
  playback,
  workspaceCamera,
) {
  let renderer,
    lightTheme = false;
  function prepareRenderer() {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setClearColor(lightTheme ? '#e1e8e4' : '#252525');
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }
  const scene = new THREE.Scene();
  const actors = new THREE.Group();
  actors.name = 'demo-xr-actors';
  stage.scene.add(actors);
  const camera = new THREE.PerspectiveCamera(100, 1, 0.015, 100);
  scene.add(new THREE.HemisphereLight('#ffffff', '#777777', 2));
  const light = new THREE.DirectionalLight('#ffffff', 3);
  light.position.set(-1, 3, 2);
  scene.add(light);
  const conversion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const inverse = new THREE.Quaternion()
    .setFromRotationMatrix(new THREE.Matrix4().set(0, -1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0, 1))
    .invert();
  const tracePoints = 4096,
    traceLifetime = 10000,
    sampleInterval = 1000 / 30;
  const controllerScale = 1.3;
  const modelBounds = new THREE.Box3().setFromObject(body.scene);
  const controllerRadius = (modelBounds.getSize(new THREE.Vector3()).length() * controllerScale) / 2;
  const controllers = [0, 1].map((side) => {
    const root = new THREE.Group();
    const model = body.scene.clone(true);
    model.scale.set((side ? 1 : -1) * controllerScale, controllerScale, controllerScale);
    root.add(model);
    actors.add(root);
    const color = new THREE.Color(side ? '#22e6c5' : '#ffa96e');
    const corners = Array.from({ length: 8 }, (_, i) =>
      new THREE.Vector3(
        (i & 1 ? modelBounds.max.x : modelBounds.min.x) * (side ? 1 : -1),
        i & 2 ? modelBounds.max.y : modelBounds.min.y,
        i & 4 ? modelBounds.max.z : modelBounds.min.z,
      ).multiplyScalar(controllerScale),
    );
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(new Float32Array((tracePoints - 1) * 6));
    geometry.setAttribute(
      'instanceOpacity',
      new THREE.InstancedBufferAttribute(new Float32Array((tracePoints - 1) * 2), 2).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    geometry.attributes.instanceStart.data.setUsage(THREE.DynamicDrawUsage);
    geometry.instanceCount = 0;
    const material = new LineMaterial({
      color,
      linewidth: 6,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      toneMapped: false,
      stencilWrite: true,
      stencilRef: side + 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp,
    });
    material.vertexShader =
      `attribute vec2 instanceOpacity; varying float trailOpacity;\n${material.vertexShader}`.replace(
        'void main() {',
        'void main() { trailOpacity = position.y < 0.5 ? instanceOpacity.x : instanceOpacity.y;',
      );
    material.fragmentShader = `varying float trailOpacity;\n${material.fragmentShader}`.replace(
      'vec4( diffuseColor.rgb, alpha )',
      'vec4( diffuseColor.rgb, alpha * trailOpacity )',
    );
    const line = new LineSegments2(geometry, material);
    line.frustumCulled = false;
    actors.add(line);
    return {
      root,
      corners,
      line,
      times: new Float64Array(tracePoints),
      positions: new Float32Array(tracePoints * 3),
      breaks: new Uint8Array(tracePoints),
      connect: false,
      origin: null,
      count: 0,
    };
  });
  const head = new THREE.Group(),
    bounds = new THREE.Box3(),
    headBounds = new THREE.Box3().setFromObject(emoji.scene);
  const headModel = emoji.scene;
  head.add(headModel);
  actors.add(head);
  actors.traverse((object) => object.layers.set(overlayLayer));
  const headWorld = new THREE.Box3();
  const forward = new THREE.Vector3(),
    separation = new THREE.Vector3(),
    controllerCenter = modelBounds.getCenter(new THREE.Vector3()),
    handCenter = new THREE.Vector3();
  let headOffset = 0,
    headTime = 0;
  const point = new THREE.Vector3(),
    crop = new THREE.Matrix4();
  const floating = canvas.parentElement;
  floating.inert = true;
  const roomBounds = new THREE.Box3();
  for (const frame of data.frames)
    for (const value of [frame.head, ...frame.controllers])
      if (value) roomBounds.expandByPoint(point.set(value[0], value[2], -value[1]));
  if (roomBounds.isEmpty()) roomBounds.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
  const robotBounds = new THREE.Box3();
  visual.bodies.forEach((body) => {
    if (body && body.userData.name !== 'world' && !body.userData.name.startsWith('objects/'))
      robotBounds.expandByObject(body);
  });
  const referenceHead = data.frames.find((frame) => frame.head)?.head;
  const actorCenter = referenceHead
    ? new THREE.Vector3(referenceHead[0], referenceHead[2], -referenceHead[1])
    : roomBounds.getCenter(new THREE.Vector3());
  const robotCenter = robotBounds.getCenter(new THREE.Vector3());
  const robotHead = visual.bodies.find((body) => body?.userData.name === 'head_pitch_link');
  const headHeight = robotHead
    ? new THREE.Box3().setFromObject(robotHead).getCenter(new THREE.Vector3()).y
    : robotBounds.max.y - 0.08;
  actors.position.set(
    robotCenter.x - actorCenter.x,
    headHeight - 0.08 - actorCenter.y,
    robotBounds.max.z + 0.24 - roomBounds.min.z,
  );
  actors.updateMatrixWorld(true);
  const workspace = new THREE.Vector3().fromArray(workspaceCamera.target);
  const workspaceDirection = new THREE.Vector3().fromArray(workspaceCamera.position).sub(workspace);
  const workspaceDistance = workspaceDirection.length();
  workspaceDirection.y *= 0.72;
  const replayAngle = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().lookAt(workspaceDirection, new THREE.Vector3(), stage.camera.up),
  );
  const framing = roomBounds.clone().expandByScalar(0.18).translate(actors.position).union(robotBounds);
  framing.min.y = Math.max(framing.min.y, workspace.y - 0.55);
  let windowMode = false;
  const mobile = () => document.body.classList.contains('mobile-workspace');
  function fitWorld(angle = stage.camera.quaternion) {
    const target = framing.getCenter(new THREE.Vector3()).lerp(workspace, 0.44).lerp(robotCenter, 0.16),
      inverse = angle.clone().invert();
    const vertical = Math.tan(THREE.MathUtils.degToRad(stage.camera.fov / 2)) * 0.94;
    const width = mobile() ? stage.renderer.domElement.clientWidth : Math.max(240, panel.offsetLeft - 40);
    const horizontal = (vertical * width) / stage.renderer.domElement.clientHeight;
    let distance = 0;
    for (let i = 0; i < 8; i++) {
      point
        .set(
          i & 1 ? framing.max.x : framing.min.x,
          i & 2 ? framing.max.y : framing.min.y,
          i & 4 ? framing.max.z : framing.min.z,
        )
        .sub(target)
        .applyQuaternion(inverse);
      distance = Math.max(
        distance,
        point.z + Math.max(Math.abs(point.x) / horizontal, Math.abs(point.y) / vertical),
      );
    }
    const position = new THREE.Vector3(
      0,
      0,
      Math.min(distance, workspaceDistance * 1.55, stage.controls.maxDistance),
    )
      .applyQuaternion(angle)
      .add(target);
    stage.transitionCamera({ position: position.toArray(), target: target.toArray() });
  }
  fitWorld(replayAngle);
  roomBounds.expandByScalar(1.2);
  roomBounds.min.y = Math.min(0, roomBounds.min.y);
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      toneMapped: false,
      uniforms: { dark: { value: new THREE.Color('#282828') }, light: { value: new THREE.Color('#303030') } },
      vertexShader: `varying vec3 worldPosition; varying vec3 faceNormal; void main() { vec4 world = modelMatrix * vec4(position, 1.0); worldPosition = world.xyz; faceNormal = normal; gl_Position = projectionMatrix * viewMatrix * world; }`,
      fragmentShader: `uniform vec3 dark; uniform vec3 light; varying vec3 worldPosition; varying vec3 faceNormal;
      void main() {
        vec3 n = abs(faceNormal);
        vec2 cell = n.x > 0.5 ? worldPosition.yz : n.y > 0.5 ? worldPosition.xz : worldPosition.xy;
        vec2 grid = floor(cell / 0.35);
        float checker = mod(grid.x + grid.y, 2.0);
        gl_FragColor = vec4(mix(dark, light, checker), 1.0);
        #include <colorspace_fragment>
      }`,
    }),
  );
  room.name = 'controller-reference-room';
  scene.add(room);
  let renderFrame = 0,
    previousTime,
    origin,
    width = 0,
    height = 0;
  function pose(node, value) {
    node.visible = !!value;
    if (!value) return;
    node.position.set(value[0], value[2], -value[1]);
    node.quaternion
      .set(value[4], value[5], value[6], value[3])
      .normalize()
      .premultiply(conversion)
      .multiply(inverse);
  }
  function reset() {
    controllers.forEach((controller) => {
      controller.count = 0;
    });
    seek();
  }
  function seek() {
    controllers.forEach((controller) => {
      controller.connect = false;
    });
    previousTime = undefined;
  }
  function appendTrace(controller, value, frameOrigin, now) {
    if (!value) {
      controller.connect = false;
      return;
    }
    const { positions, times, breaks } = controller;
    if (controller.count === tracePoints) {
      positions.copyWithin(0, 3);
      times.copyWithin(0, 1);
      breaks.copyWithin(0, 1);
      controller.count--;
    }
    const index = controller.count++,
      offset = index * 3;
    times[index] = now;
    breaks[index] = controller.connect && controller.origin === frameOrigin ? 0 : 1;
    positions[offset] = value[0];
    positions[offset + 1] = value[2];
    positions[offset + 2] = -value[1];
    controller.connect = true;
    controller.origin = frameOrigin;
  }
  function scrub(sampler, from, to) {
    const count = Math.min(600, Math.max(1, Math.ceil(Math.abs(to - from) * 30))),
      now = performance.now();
    for (let i = 0; i <= count; i++) {
      const frame = sampler.sample(from + ((to - from) * i) / count, true);
      controllers.forEach((controller, side) =>
        appendTrace(controller, frame.controllers[side], frame.origin, now),
      );
      origin = frame.origin;
    }
    previousTime = to;
    invalidate();
  }
  function syncCamera() {
    bounds.makeEmpty();
    if (head.visible) {
      head.updateMatrixWorld(true);
      bounds.union(headWorld.copy(headBounds).applyMatrix4(head.matrixWorld));
    }
    for (const { root, corners } of controllers) {
      if (root.visible)
        corners.forEach((corner) => bounds.expandByPoint(point.copy(corner).applyMatrix4(root.matrixWorld)));
    }
    for (const { positions, count } of controllers) {
      for (let i = 0; i < count; i++)
        bounds.expandByPoint(point.fromArray(positions, i * 3).add(actors.position));
    }
    actors.visible = !windowMode;
    let showCollapse = !mobile() && actors.visible && head.visible;
    if (showCollapse) {
      point.copy(head.position).add(actors.position);
      point.y += 0.24;
      point.project(stage.camera);
      const x = ((point.x + 1) * stage.renderer.domElement.clientWidth) / 2,
        y = ((1 - point.y) * stage.renderer.domElement.clientHeight) / 2;
      showCollapse =
        point.z >= -1 && point.z <= 1 && x >= 28 && x <= innerWidth - 28 && y >= 28 && y <= innerHeight - 28;
      collapse.style.transform = `translate3d(${x - 18}px,${y - 18}px,0)`;
    }
    collapse.classList.toggle('visible', showCollapse);
    collapse.inert = !showCollapse;
    if (!windowMode || bounds.isEmpty()) return false;
    const nextWidth = Math.round(canvas.clientWidth),
      nextHeight = Math.round(canvas.clientHeight);
    if (!nextWidth || !nextHeight) return false;
    if (nextWidth !== width || nextHeight !== height) {
      width = nextWidth;
      height = nextHeight;
      renderer.setSize(width, height, false);
    }
    point.copy(bounds.min).add(bounds.max).multiplyScalar(0.5).project(stage.camera);
    const fullWidth = stage.renderer.domElement.clientWidth,
      fullHeight = stage.renderer.domElement.clientHeight,
      cropWidth = width,
      cropHeight = height;
    const centerX = ((point.x + 1) * fullWidth) / 2,
      centerY = ((1 - point.y) * fullHeight) / 2;
    camera.copy(stage.camera, false);
    const left = centerX - cropWidth / 2,
      top = centerY - cropHeight / 2;
    crop.set(
      fullWidth / cropWidth,
      0,
      0,
      (fullWidth - 2 * left - cropWidth) / cropWidth,
      0,
      fullHeight / cropHeight,
      0,
      (2 * top + cropHeight - fullHeight) / cropHeight,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
    );
    camera.projectionMatrix.premultiply(crop);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    roomBounds.expandByPoint(point.copy(camera.position).sub(actors.position).addScalar(0.6));
    roomBounds.expandByPoint(point.copy(camera.position).sub(actors.position).addScalar(-0.6));
    roomBounds.getCenter(room.position);
    roomBounds.getSize(room.scale);
    room.position.add(actors.position);
    return true;
  }
  function invalidate() {
    if (!renderFrame) renderFrame = requestAnimationFrame(render);
  }
  function render() {
    const now = performance.now();
    renderFrame = 0;
    let active = false;
    controllers.forEach((controller) => {
      const { line, times, positions, breaks } = controller,
        vertices = line.geometry.attributes.instanceStart.data,
        opacity = line.geometry.attributes.instanceOpacity;
      let expired = 0;
      while (expired < controller.count && now - times[expired] >= traceLifetime) expired++;
      if (expired) {
        controller.count -= expired;
        times.copyWithin(0, expired, expired + controller.count);
        positions.copyWithin(0, expired * 3, (expired + controller.count) * 3);
        breaks.copyWithin(0, expired, expired + controller.count);
      }
      let count = 0;
      for (let i = controller.count - 1; i > 0; i--) {
        if (breaks[i]) continue;
        for (let j = i - 1; j <= i; j++) {
          opacity.array[count] = 1 - THREE.MathUtils.clamp((now - times[j]) / traceLifetime, 0, 1);
          const offset = count++ * 3;
          vertices.array[offset] = positions[j * 3];
          vertices.array[offset + 1] = positions[j * 3 + 1];
          vertices.array[offset + 2] = positions[j * 3 + 2];
        }
      }
      line.visible = count > 0;
      line.geometry.instanceCount = count / 2;
      vertices.needsUpdate = true;
      opacity.needsUpdate = true;
      active ||= controller.count > 0;
    });
    if (syncCamera()) {
      actors.visible = true;
      scene.add(actors);
      actors.updateMatrixWorld(true);
      renderer.render(scene, camera);
      stage.scene.add(actors);
      actors.updateMatrixWorld(true);
      actors.visible = false;
    }
    stage.invalidate();
    if (active) invalidate();
  }
  function update(frame, time) {
    if (origin !== frame.origin) seek();
    origin = frame.origin;
    const now = performance.now(),
      advancing = time !== previousTime;
    pose(head, frame.head);
    controllers.forEach((controller, side) => {
      const { root, times } = controller;
      pose(root, frame.controllers[side]);
      if (!root.visible) {
        controller.connect = false;
        return;
      }
      root.updateMatrixWorld(true);
      if (!advancing || (controller.count && now - times[controller.count - 1] < sampleInterval)) return;
      appendTrace(controller, frame.controllers[side], frame.origin, now);
    });
    if (head.visible) {
      const now = performance.now();
      forward.set(0, 0, -1).applyQuaternion(head.quaternion);
      head.position.y += 0.08;
      head.position.addScaledVector(forward, -0.14);
      let offset = THREE.MathUtils.lerp(headOffset, 0, 1 - Math.exp(-Math.max(0, now - headTime) / 180));
      for (let pass = 0; pass < controllers.length; pass++)
        controllers.forEach(({ root }, side) => {
          if (!root.visible) return;
          handCenter.copy(controllerCenter).multiplyScalar(controllerScale);
          handCenter.x *= side ? 1 : -1;
          handCenter.applyMatrix4(root.matrixWorld).sub(actors.position);
          separation.copy(head.position).sub(handCenter);
          const along = separation.dot(forward),
            radius = 0.16 + controllerRadius + 0.045;
          const perpendicular = separation.lengthSq() - along * along;
          if (perpendicular >= radius * radius) return;
          const distance = Math.sqrt(radius * radius - perpendicular);
          if (offset > along - distance && offset < along + distance) offset = along + distance;
        });
      headOffset = offset;
      head.position.addScaledVector(forward, -headOffset);
      headTime = now;
    }
    previousTime = time;
    invalidate();
  }
  const observer = new ResizeObserver(invalidate);
  observer.observe(stage.renderer.domElement);
  observer.observe(panel);
  observer.observe(canvas);
  stage.controls.addEventListener('change', invalidate);
  const unobserveTheme = observeTheme((theme) => {
    lightTheme = theme === 'light';
    renderer?.setClearColor(lightTheme ? '#e1e8e4' : '#252525');
    room.material.uniforms.dark.value.set(lightTheme ? '#dce4df' : '#282828');
    room.material.uniforms.light.value.set(lightTheme ? '#e5ece8' : '#303030');
    invalidate();
  });
  invalidate();
  return {
    update,
    reset,
    scrub,
    setWindow(value) {
      if (value && !renderer) prepareRenderer();
      windowMode = value;
      playback.classList.toggle('expanded', value);
      floating.classList.toggle('visible', value);
      floating.inert = !value;
      if (!value) fitWorld();
      invalidate();
    },
    dispose() {
      unobserveTheme();
      cancelAnimationFrame(renderFrame);
      observer.disconnect();
      stage.controls.removeEventListener('change', invalidate);
      actors.removeFromParent();
      disposeScene(actors);
      disposeScene(scene);
      renderer?.dispose();
      stage.invalidate();
    },
  };
}
