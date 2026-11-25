import { Matrix4, AmbientLight, Color, DirectionalLight, ExtrudeGeometry, Group, Mesh, MeshStandardMaterial, OrthographicCamera, Quaternion, Scene, Shape, Vector3, WebGLRenderer, CylinderGeometry } from 'three';
import { createPoseAxes } from './pose-axes.js';
import qrcode from 'qrcode-generator';
import { disposeScene } from './scene.js';
import { icon, statusDot, createPeer, readPose, writeTarget, STALE_MS } from './runtime.js';
import { observeTheme } from './theme.js';


function createPhoneDoll(container, mapping) {
  const scene = new Scene();
  scene.background = new Color('#292b2c');
  const camera = new OrthographicCamera(-1.7, 1.7, 1.55, -1.55, 0.1, 20);
  camera.up.set(0, 0, 1);
  camera.position.set(-4, 0, 3.8);
  camera.lookAt(0, 0, 0);
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', '手机实时姿态与当前机器人手的方向箭头');
  container.prepend(renderer.domElement);
  scene.add(new AmbientLight(0xffffff, 2.2));
  const key = new DirectionalLight(0xffffff, 3.2);
  key.position.set(-3, -4, 6);
  scene.add(key);
  const fill = new DirectionalLight(0xbad5e6, 1.2);
  fill.position.set(3, 4, 1);
  scene.add(fill);
  const phone = new Group();
  const axes = createPoseAxes();
  scene.add(phone, axes);
  const material = (color, metalness = 0) => new MeshStandardMaterial({ color, roughness: 0.55, metalness });
  const silver = material('#bfc2c5', 0.55), front = material('#37393a'), grey = material('#808485');
  const white = material('#ffffff'), teal = material('#00b38b'), coral = material('#ff5c63'), lens = material('#34393b', 0.25);
  function rounded(parent, width, height, radius, depth, x, y, z, surface) {
    const shape = new Shape();
    const l = -width / 2, r = width / 2, b = -height / 2, t = height / 2;
    shape.moveTo(l + radius, b);
    shape.lineTo(r - radius, b); shape.quadraticCurveTo(r, b, r, b + radius);
    shape.lineTo(r, t - radius); shape.quadraticCurveTo(r, t, r - radius, t);
    shape.lineTo(l + radius, t); shape.quadraticCurveTo(l, t, l, t - radius);
    shape.lineTo(l, b + radius); shape.quadraticCurveTo(l, b, l + radius, b);
    const geometry = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 8, steps: 1 });
    geometry.translate(0, 0, -depth / 2);
    const mesh = new Mesh(geometry, surface);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  rounded(phone, 0.94, 1.87, 0.13, 0.10, 0, 0, 0, silver);
  rounded(phone, 0.90, 1.83, 0.12, 0.006, 0, 0, 0.054, front);
  rounded(phone, 0.22, 0.07, 0.006, 0.004, -0.27, 0.73, 0.060, white);
  rounded(phone, 0.23, 0.07, 0.006, 0.004, -0.045, 0.73, 0.060, grey);
  rounded(phone, 0.21, 0.10, 0.045, 0.004, 0.28, 0.73, 0.060, teal);
  rounded(phone, 0.77, 0.15, 0.065, 0.004, 0, 0.51, 0.060, grey);
  rounded(phone, 0.16, 0.10, 0.045, 0.004, 0.27, 0.51, 0.064, coral);
  rounded(phone, 0.77, 0.29, 0.08, 0.004, 0, 0.24, 0.060, grey);
  const selected = rounded(phone, 0.34, 0.24, 0.065, 0.004, -0.185, 0.24, 0.064, white);
  const grip = rounded(phone, 0.77, 0.28, 0.08, 0.004, 0, -0.08, 0.060, teal);
  const hold = rounded(phone, 0.77, 0.65, 0.09, 0.004, 0, -0.60, 0.060, grey);
  const back = new Group();
  back.rotation.y = Math.PI;
  phone.add(back);
  rounded(back, 0.90, 1.83, 0.12, 0.004, 0, 0, 0.053, silver);
  rounded(back, 0.78, 0.47, 0.09, 0.014, 0, 0.58, 0.061, grey);
  const lensGeometry = new CylinderGeometry(0.067, 0.067, 0.012, 24);
  for (const [x, y] of [[-0.24, 0.58], [-0.08, 0.69], [-0.08, 0.47]]) {
    const mesh = new Mesh(lensGeometry, lens);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(x, y, 0.076);
    back.add(mesh);
  }
  const rotation = new Quaternion();
  let frame = 0, disposed = false;
  const draw = () => {
    frame = 0;
    if (!disposed && !document.hidden) renderer.render(scene, camera);
  };
  function invalidate() { if (!disposed && !frame) frame = requestAnimationFrame(draw); }
  const resize = new ResizeObserver(() => {
    const width = container.clientWidth, height = container.clientHeight;
    if (!width || !height) return;
    const extent = 1.65 / Math.min(1, width / height);
    camera.left = -extent * width / height;
    camera.right = extent * width / height;
    camera.top = extent; camera.bottom = -extent;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    invalidate();
  });
  resize.observe(container);
  document.addEventListener('visibilitychange', invalidate);
  const unobserveTheme = observeTheme((theme) => { scene.background.set(theme === 'light' ? '#e1e8e4' : '#292b2c'); invalidate(); });
  return {
    orientation(value) { phone.quaternion.copy(mapping).multiply(value); invalidate(); },
    target(value) { if (value && axes.quaternion.angleTo(rotation.copy(value)) > 0.00001) { axes.quaternion.copy(rotation); invalidate(); } },
    state({ side, closed, enabled, stale }) {
      selected.position.x = side ? 0.185 : -0.185;
      grip.material = closed ? white : teal;
      hold.material = enabled ? white : grey;
      container.dataset.stale = String(stale);
      invalidate();
    },
    dispose() {
      unobserveTheme();
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      document.removeEventListener('visibilitychange', invalidate);
      disposeScene(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}


const mapping = new Quaternion().setFromRotationMatrix(new Matrix4().set(0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1));
const inverseMapping = mapping.clone().invert();

export function createPhone(actions) {
  let panel, helpers, peer, metadata, targets, active, room, request, doll;
  let calibration = 0, previewSequence = 0, lastPreview = 0;
  const inputTargets = [0, 1].map(() => Array.from({ length: 4 }, (_, row) => [0, 0, 0, row === 3 ? 1 : 0]));
  const sample = { quaternion: new Quaternion(), position: new Vector3() }, delta = new Quaternion(), handRotation = new Quaternion();
  let generation = 0, epoch = 0, lastRequest = 0, timer, expiry;
  let phase = 'pairing', detail = '正在准备二维码…', link = '', qr = '', sensor = 'waiting', name = '手机';
  let side = 0, grips = [false, false], sceneReady = false, paused = false;
  const rotation = new Quaternion(), position = new Vector3(), matrix = new Matrix4(), scale = new Vector3(1, 1, 1);
  const send = (message) => peer?.send(message);
  function sendState() {
    send({ type: 'state', computer: location.hostname, side, grips, ready: sceneReady && !paused, grippers: !!metadata?.grippers, enabled: !!active, epoch: active?.epoch || 0 });
    update();
  }
  function stopInput(reason = '') {
    const previous = active;
    active = null;
    if (previous) send({ type: 'stopped', epoch: previous.epoch, request: previous.request, reason });
    sendState();
  }
  function selectSide(value) {
    if (value !== 0 && value !== 1) return;
    stopInput();
    side = value;
    sendState();
  }
  function grip(value) {
    if (!sceneReady || phase !== 'connected') return;
    grips[value] = !grips[value];
    actions.grip(value, grips[value]);
    sendState();
  }
  function control(message) {
    if (message.type === 'hello') {
      name = String(message.name || '手机').slice(0, 40);
      sendState();
    } else if (message.type === 'sensor') {
      const previousCalibration = calibration;
      sensor = ['ready', 'calibrating', 'uncalibrated', 'error'].includes(message.state) ? message.state : 'waiting';
      calibration = Number.isSafeInteger(message.calibration) ? message.calibration : 0;
      if (calibration !== previousCalibration) { previewSequence = 0; lastPreview = 0; }
      detail = '';
      if (sensor !== 'ready') stopInput();
      draw();
    } else if (message.type === 'ping' && Number.isFinite(message.time)) send({ type: 'pong', time: message.time, desktop: performance.now() });
    else if (message.type === 'select') selectSide(message.side);
    else if (message.type === 'grip' && (message.side === 0 || message.side === 1)) grip(message.side);
    else if (message.type === 'begin') {
      if (!Number.isSafeInteger(message.request) || message.request <= lastRequest) return;
      lastRequest = message.request;
      stopInput();
      const q = message.quaternionWXYZ, age = performance.now() - message.time;
      if (!sceneReady || paused || !targets || sensor !== 'ready' || message.calibration !== calibration || !Number.isFinite(age) || age > STALE_MS || age < -100 || !Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite) || Math.abs(Math.hypot(...q) - 1) > 0.02 || document.hidden) { send({ type: 'rejected', request: message.request, reason: '请等待场景和传感器就绪，并保持电脑页面可见' }); return; }
      const anchor = new Matrix4().set(...targets[side].flat());
      active = { epoch: ++epoch, request: message.request, side, position: new Vector3().setFromMatrixPosition(anchor), rotation: new Quaternion().setFromRotationMatrix(anchor), reference: new Quaternion(q[1], q[2], q[3], q[0]).normalize().invert(), lastPose: message.time };
      clearTimeout(timer);
      watchPose();
      send({ type: 'begin', request: message.request, epoch: active.epoch });
      sendState();
    } else if (message.type === 'stop') {
      if (active?.request === message.request) stopInput();
    } else if (message.type === 'bye') disconnect('手机已断开，请重新配对');
  }
  function watchPose() {
    timer = undefined;
    const now = performance.now();
    if (active && (now - active.lastPose >= STALE_MS || !peer.connected)) stopInput('输入中断，请松开后重新按住');
    doll?.state({ side, closed: grips[side], enabled: !!active, stale: now - lastPreview >= STALE_MS });
    const remaining = STALE_MS - (now - (active?.lastPose ?? lastPreview));
    if (remaining > 0) timer = setTimeout(watchPose, remaining);
  }
  function pose(buffer) {
    if (!actions.isActive() || document.hidden || sensor !== 'ready') return;
    const value = sample, now = performance.now();
    if (!readPose(buffer, value) || value.calibration !== calibration || value.sequence <= previewSequence || value.time <= lastPreview || now - value.time > STALE_MS || value.time - now > 100) return;
    previewSequence = value.sequence;
    lastPreview = value.time;
    timer ??= setTimeout(watchPose, STALE_MS - (now - value.time));
    doll?.orientation(value.quaternion);
    doll?.state({ side, closed: grips[side], enabled: !!active, stale: false });
    if (!active || !sceneReady || paused || value.epoch !== active.epoch || value.time <= active.lastPose) return;
    active.lastPose = value.time;
    delta.copy(value.quaternion).multiply(active.reference);
    rotation.copy(mapping).multiply(delta).multiply(inverseMapping).multiply(active.rotation).normalize();
    position.copy(value.position).applyQuaternion(mapping).add(active.position);
    matrix.compose(position, rotation, scale);
    actions.target(active.side, writeTarget(matrix, inputTargets[active.side]));
    doll?.target(rotation);
  }
  function disconnect(reason) {
    active = null;
    peer?.close();
    peer = null;
    clearTimeout(timer); timer = undefined;
    clearTimeout(expiry);
    phase = 'error';
    detail = reason;
    draw();
  }
  async function pair() {
    const attempt = ++generation;
    request?.abort();
    request = new AbortController();
    peer?.close();
    peer = null;
    active = null;
    clearTimeout(timer); timer = undefined;
    clearTimeout(expiry);
    calibration = previewSequence = lastPreview = 0;
    phase = 'pairing'; detail = '正在准备二维码…'; qr = link = ''; sensor = 'waiting'; lastRequest = 0;
    draw();
    try {
      const base = new URL('api/phone/', new URL(import.meta.env.BASE_URL, location.origin));
      const configResponse = await fetch(new URL('config', base), { signal: request.signal });
      if (!configResponse.ok || !configResponse.headers.get('content-type')?.includes('application/json')) throw new Error('手机配对服务不可用，请稍后重试');
      const config = await configResponse.json();
      const response = await fetch(new URL('rooms', base), { method: 'POST', signal: request.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '无法创建配对');
      if (attempt !== generation) return;
      room = data;
      const url = new URL(`${import.meta.env.BASE_URL}phone/`, config.origin);
      url.searchParams.set('room', room.id);
      url.hash = new URLSearchParams({ token: room.phoneToken }).toString();
      link = url.href;
      const code = qrcode(0, 'M');
      code.addData(link);
      code.make();
      qr = code.createDataURL(5, 20);
      detail = '将手机与当前电脑接入同一局域网，扫描二维码进入遥操页面并完成配对。';
      draw();
      peer = createPeer({
        role: 'desktop', room: room.id, token: room.ownerToken,
        onOpen() {
          if (attempt !== generation) return;
          clearTimeout(expiry);
          phase = 'connected'; detail = ''; draw(); sendState(); actions.enter();
        },
        onControl: control, onPose: pose,
        onStatus(reason) { stopInput(); detail = reason; update(); },
        onClose(reason) { if (attempt === generation) disconnect(reason); },
      });
      expiry = setTimeout(() => { if (phase !== 'connected') disconnect('二维码已过期，请刷新后重新扫码'); }, Math.max(0, room.expiresAt - Date.now()));
    } catch (error) { if (attempt === generation && error.name !== 'AbortError') disconnect(error.message === 'Failed to fetch' ? '无法连接手机配对服务，请检查网络' : error.message); }
  }
  function update() {
    if (!panel) return;
    if (panel.dataset.phoneLayout === 'pairing') {
      const placeholder = panel.querySelector('.phone-qr');
      if (qr) {
        let image = placeholder.querySelector('img');
        if (!image) {
          image = document.createElement('img');
          image.id = 'phone-qr';
          image.alt = '扫描二维码连接手机遥操';
          placeholder.replaceChildren(image);
        }
        if (image.getAttribute('src') !== qr) image.src = qr;
      } else placeholder.innerHTML = icon(phase === 'error' ? 'caution' : 'loading', 42);
      panel.querySelector('.phone-pairing-detail').textContent = detail;
      return;
    }
    if (!panel.querySelector('#phone-connection')) return;
    panel.querySelector('#phone-name').textContent = name;
    updateDollTarget();
    panel.querySelector('#phone-sensor').textContent = detail || (active ? '正在操控' : { ready: '松开保持 · 按住移动或转动', uncalibrated: '请在手机上完成 IMU 校准', calibrating: '正在校准 IMU，请保持手机静止 3 秒', waiting: '等待手机授权 IMU', error: '手机传感器不可用' }[sensor]);
    panel.querySelector('#phone-sensor').dataset.active = String(!!active);
    doll?.state({ side, closed: grips[side], enabled: !!active, stale: !lastPreview || performance.now() - lastPreview > STALE_MS });
    panel.querySelectorAll('[data-phone-side]').forEach((button) => { const selected = Number(button.dataset.phoneSide) === side; button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected)); });
    panel.querySelectorAll('[data-phone-grip]').forEach((button) => {
      const value = Number(button.dataset.phoneGrip);
      button.classList.toggle('selected', grips[value]);
      button.disabled = !sceneReady;
      button.setAttribute('aria-pressed', String(grips[value]));
      button.querySelector('small').textContent = `${value ? '右' : '左'}${metadata?.grippers ? '侧夹爪' : '手握合'}`;
    });
  }
  function draw() {
    if (!panel || !actions.isActive()) return;
    const layout = phase === 'connected' ? sensor === 'ready' ? 'calibrated' : 'connected' : 'pairing';
    if (panel.dataset.phoneLayout === layout) { update(); return; }
    doll?.dispose(); doll = null;
    const populate = () => {
      panel.dataset.phoneLayout = layout;
      panel.classList.toggle('phone-session', layout !== 'pairing');
      panel.classList.toggle('phone-pairing', layout === 'pairing');
      update();
    };
    if (layout !== 'pairing') {
      helpers.animatePanel(panel, `<div class="phone-session-icon">${icon('phone', 64)}</div><h1>手机遥操作</h1><p>按住手机上的操控区域，移动或转动当前手。松开保持当前位姿，再次按住从新的起点继续。</p><div id="phone-connection" class="phone-connection">${statusDot('green')}<strong>已连接</strong><span id="phone-name"></span></div><div id="phone-sensor" class="phone-sensor" role="status" aria-live="polite"></div>${layout === 'calibrated' ? '<div class="phone-doll" id="phone-doll"><span class="phone-doll-stale">等待 IMU 数据</span></div>' : ''}<aside class="notice info">${icon('tips', 48)}<div><strong>小技巧</strong><span>建议仅在移动手机时按住使能按键，静止时松开，以抑制零点漂移。</span></div></aside><div class="hint">${icon('command', 25)}<span>点击或使用 Q / E 开合双手。手机上也可操作。</span></div><div class="grip-controls">${[0, 1].map((value) => `<button type="button" data-phone-grip="${value}"><kbd><span>${value ? 'E' : 'Q'}</span></kbd><strong>开合<small></small></strong></button>`).join('')}</div><div class="segmented phone-side">${[0, 1].map((value) => `<button type="button" data-phone-side="${value}">${icon('palm', 27)}<span>${value ? '右手' : '左手'}</span></button>`).join('')}</div>${helpers.wristCameras}<button type="button" id="phone-end" class="phone-end">${icon('stop', 16)}结束遥操</button>`, populate);
      if (layout === 'calibrated') {
        doll = createPhoneDoll(panel.querySelector('#phone-doll'), mapping);
        doll.orientation(sample.quaternion);
        updateDollTarget(); update();
      }
      panel.querySelector('#phone-end').onclick = () => { stop(); actions.exit(); };
      panel.querySelectorAll('[data-phone-side]').forEach((button) => { button.onclick = () => selectSide(Number(button.dataset.phoneSide)); });
      panel.querySelectorAll('[data-phone-grip]').forEach((button) => { button.onclick = () => grip(Number(button.dataset.phoneGrip)); });
    } else {
      helpers.animatePanel(panel, `${helpers.back()}<h1>使用手机</h1><p>将同一局域网下的手机作为遥操设备，按住使能后用 IMU 估计相对位移和朝向。</p><div class="phone-qr"></div><p class="phone-pairing-detail" role="status" aria-live="polite"></p><button type="button" id="phone-refresh" class="pill-button">${icon('refresh', 22)}刷新</button>`, populate);
      panel.querySelector('#phone-refresh').onclick = () => { void pair(); };
    }
  }
  function updateDollTarget() {
    if (!doll || !targets?.[side]) return;
    matrix.set(...targets[side].flat());
    handRotation.setFromRotationMatrix(matrix);
    doll.target(handRotation);
  }
  function stop() {
    ++generation;
    doll?.dispose(); doll = null;
    request?.abort();
    send({ type: 'bye' });
    peer?.close(); peer = null; active = null; room = null;
    clearTimeout(timer); timer = undefined; clearTimeout(expiry);
    phase = 'pairing'; link = qr = '';
    if (panel) delete panel.dataset.phoneLayout;
    panel = null;
  }
  const onVisibility = () => { if (document.hidden) stopInput('电脑页面已隐藏，请重新按住操控'); };
  const onKey = (event) => {
    if (!actions.isActive() || phase !== 'connected' || !sceneReady || event.repeat || event.ctrlKey || event.metaKey || event.altKey || document.activeElement?.closest('input,select,textarea,[contenteditable=true]')) return;
    if (event.code === 'KeyQ' || event.code === 'KeyE') { event.preventDefault(); grip(event.code === 'KeyQ' ? 0 : 1); }
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('keydown', onKey);
  return {
    render(container, api) { if (panel !== container) delete container.dataset.phoneLayout; panel = container; helpers = api; draw(); if (!room && phase === 'pairing') void pair(); },
    setScene(value, currentTargets) { stopInput('场景已切换，请重新按住操控'); metadata = value; targets = currentTargets; sceneReady = !!value; grips = [false, false]; sendState(); },
    updateTargets(value) { targets = value; updateDollTarget(); },
    setPaused(value) { if (paused === !!value) return; paused = !!value; stopInput('场景已暂停或恢复，请重新按住操控'); },
    hold() { stopInput('场景状态已改变，请重新按住操控'); },
    stop,
    get link() { return link; },
    dispose() { stop(); document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('keydown', onKey); },
  };
}
