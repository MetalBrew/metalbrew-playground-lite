import { handSkill } from './hand-skills.js';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Downloads, icon, manifest, statusDot as dot, writeTarget } from './runtime.js';
import config from '../package.json';
import { teleopScale } from './teleop-ruler.js';
import { readMappingMode, saveMappingMode } from './teleop-mapping-preference.js';
const app = config.xr;
const apkURL = manifest['xr/metalbrew-xr.apk'].url;
const apkRevision = new URL(apkURL).searchParams.get('asset');

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const makeJoint = () => ({ position: new Float64Array(3), quaternionWXYZ: new Float64Array(4), flags: 0 });
function joint(view, offset, result) {
  const largest = view.getUint8(offset + 12), q = result.quaternionWXYZ;
  if (largest > 3) throw new Error('头显姿态协议错误');
  let sum = 0, cursor = offset + 6;
  for (let i = 0; i < 4; i++) if (i !== largest) { q[i] = view.getInt16(cursor, true) / 46339.5358; sum += q[i] * q[i]; cursor += 2; }
  q[largest] = Math.sqrt(Math.max(0, 1 - sum));
  for (let i = 0; i < 3; i++) result.position[i] = view.getInt16(offset + i * 2, true) * 0.001;
  result.flags = view.getUint8(offset + 25);
  if (result.axes) {
    result.buttons = view.getUint16(offset + 26, true);
    result.axesSupported = view.getUint8(offset + 30);
    for (let i = 0; i < 4; i++) result.axes[i] = Math.max(-1, view.getInt16(offset + 31 + i * 2, true) / 32767);
  }
  return result;
}
const FOCUSED = 1, ENABLED = 2, HAND_TRACKING = 4, RAW_CONTROLLERS = 8, GESTURE_MODE = 16, HAND_SKILL = 32;
const VALID_POSE = 3, TRACKED_POSE = 0x4f, HELD = 0x80;
const skeletonOffset = [157, 851];
const appHome = [[.2306, .167, .1483753], [.2306, -.167, .1483753]];
const tracked = (node) => (node.flags & TRACKED_POSE) === TRACKED_POSE;
const fingerChains = [[2, 3, 4], [7, 8, 9], [12, 13, 14], [17, 18, 19], [22, 23, 24]];

const historyKey = 'metalbrew.xr.usb-devices';
const selectionKey = 'metalbrew.xr.usb-device';
const deviceStates = {
  disconnected: ['断开', 'red'], missing: ['未安装', 'yellow'], update: ['待更新', 'blue'], ready: ['已就绪', 'green'],
};
function history() {
  try { return JSON.parse(localStorage.getItem(historyKey) || '[]'); }
  catch { return []; }
}
const stateOf = (device) => !device.adb ? 'disconnected' : !device.versionCode ? 'missing' : device.versionCode === app.code && device.apkRevision === apkRevision ? 'ready' : 'update';
const stateLabel = (device) => { const [text, color] = deviceStates[stateOf(device)]; return `<span class="xr-device-state">${dot(color)}${text}</span>`; };

export function createXR(actions) {
  let library, initialization, observer, panel, helpers;
  const devices = new Map(history().map((device) => [device.serial, { ...device, adb: null }]));
  let selected = localStorage.getItem(selectionKey) || devices.keys().next().value || '';
  let busy = false, refreshPending = false, disposed = false;
  let channel, connecting, inputGrippers, generation = 0, lastPacket = 0, calibration, rawSession, rawEpoch, sequence = 0;
  let meta, targets, statusTimer, wristOffsets;
  let scale = 1, mapping = readMappingMode(), paused = false, preview, previewContainer, previewGeneration = 0, relativeFrame;
  const previewDownloads = new Downloads(() => {});
  const actual = [new Matrix4(), new Matrix4()], actualValid = [false, false];
  const sceneHome = [new Matrix4(), new Matrix4()];
  const inputPose = new Matrix4();
  const nodes = Array.from({ length: 3 }, () => ({ ...makeJoint(), axes: new Float64Array(4) }));
  const controllers = [makeJoint(), makeJoint()];
  const handNodes = [0, 1].map(() => Array.from({ length: 26 }, makeJoint));
  const handTargets = [Array(20).fill(0), Array(20).fill(0)], gripTargets = [[0], [0]];
  const inputTargets = [0, 1].map(() => [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]);
  const inverseHead = new Matrix4(), relative = new Matrix4(), target = new Matrix4(), anchor = new Vector3();
  const position = new Vector3(), rotation = new Quaternion(), targetPosition = new Vector3(), targetRotation = new Quaternion(), unit = new Vector3(1, 1, 1);
  const inverseWrist = new Quaternion(), handRotation = new Quaternion(), previousBone = new Quaternion(), nextBone = new Quaternion();
  function matrixOf(node, matrix) {
    const q = node.quaternionWXYZ;
    return matrix.compose(position.fromArray(node.position), rotation.set(q[1], q[2], q[3], q[0]).normalize(), unit);
  }
  const notify = (text) => helpers?.toast(text);
  const effectiveScale = () => mapping === 'relative' ? 1 : scale;
  function resetMapping() {
    calibration = null; relativeFrame = null;
    if (preview) for (let side = 0; side < 2; side++) preview.input(side, inputPose, false, false);
  }
  function disposePreview() {
    previewGeneration++; previewDownloads.cancel();
    preview?.dispose(); preview = null; previewContainer = null;
  }
  function save() {
    localStorage.setItem(historyKey, JSON.stringify([...devices.values()].map(({ serial, name, model, versionName, versionCode }) => ({ serial, name, model, versionName, versionCode }))));
    localStorage.setItem(selectionKey, selected);
  }
  function current() {
    const device = devices.get(selected);
    if (!device?.adb) throw new Error('请先通过 USB 连接并授权头显。');
    return device;
  }
  function disconnected(record, adb) {
    if (record.adb !== adb) return;
    record.adb = null;
    record.installed = null;
    if (channel?.record === record) {
      stop();
      actions.status({ connected: false, tracking: 'disconnected', detail: 'USB 已断开，机器人保持当前目标' });
    }
    renderList();
  }
  async function inspect(device) {
    const lib = await adbLibrary();
    let record = devices.get(device.serial);
    if (!record) {
      record = { serial: device.serial, name: device.name, model: device.name, versionName: '', versionCode: 0, adb: null };
      devices.set(record.serial, record);
    }
    record.device = device;
    if (!record.adb) {
      const adb = await lib.connectUSB(device);
      if (disposed) { await adb.close(); return; }
      record.adb = adb;
      adb.disconnected.then(() => disconnected(record, adb), () => disconnected(record, adb));
    }
    const adb = record.adb;
    const [name, model, marketName, version] = await Promise.all([
      lib.shell(adb, 'settings get global device_name'),
      adb.getProp('ro.product.model'),
      adb.getProp('ro.product.marketname'),
      lib.shell(adb, `dumpsys package ${lib.packageName}`),
    ]);
    const versionCode = Number(/versionCode=(\d+)/.exec(version)?.[1] || 0);
    let revision = null;
    if (versionCode === app.code && record.adb === adb) {
      const apk = /^[ \t]*codePath=(\/data\/app\/[\w~./=+-]+)[ \t]*$/m.exec(version)?.[1];
      if (apk) {
        const digest = await lib.shell(adb, `sha256sum '${apk}/base.apk'`).catch(() => '');
        revision = /^([a-f0-9]{16})[a-f0-9]{48}\s/.exec(digest)?.[1] ?? null;
      }
    }
    if (record.adb !== adb) return;
    record.model = model.trim() || device.name;
    const friendly = name.trim() !== 'null' ? name.trim() : '';
    record.name = friendly && friendly !== record.model ? friendly : marketName.trim() || friendly || record.model;
    record.versionName = /versionName=(\S+)/.exec(version)?.[1] || '';
    record.versionCode = versionCode;
    if (versionCode !== app.code || (revision && revision !== apkRevision)) record.installed = null;
    record.apkRevision = revision ?? (record.installed === adb ? apkRevision : null);
    if (!selected) selected = record.serial;
    save();
  }
  async function refresh() {
    const lib = await adbLibrary();
    if (!lib.manager) return;
    const available = await lib.manager.getDevices();
    for (const device of available) await inspect(device);
  }
  async function operation(task) {
    if (busy || disposed) return;
    busy = true;
    renderList();
    try { await task(); }
    catch (error) {
      if (error.name !== 'NotFoundError') notify(error.name === 'DeviceBusyError' ? '设备正由其他 ADB 程序使用，请退出占用程序后重新连接。' : error.message);
    } finally {
      busy = false;
      renderList();
      if (refreshPending) { refreshPending = false; void operation(refresh); }
    }
  }
  async function initialize() {
    const lib = await adbLibrary();
    if (disposed || !lib.manager) return;
    observer = await lib.manager.trackDevices();
    if (disposed) { observer.stop(); return; }
    observer.onDeviceAdd(() => {
      if (busy) refreshPending = true;
      else void operation(refresh);
    });
    await operation(refresh);
  }
  function renderList() {
    const body = panel?.querySelector('#xr-devices');
    if (!body) return;
    body.innerHTML = [...devices.values()].map((device) => `<tr><td><strong>${escape(device.name)}</strong><small>${escape(device.serial)}</small></td><td>${stateLabel(device)}</td><td>${escape(device.versionName || '—')}</td></tr>`).join('');
    const record = devices.get(selected);
    const picker = panel.querySelector('#xr-device');
    picker.innerHTML = `${record ? '' : '<option value="">请选择 USB 设备</option>'}${[...devices.values()].map((device) => `<option value="${escape(device.serial)}">${escape(device.name)} · ${escape(device.serial)}</option>`).join('')}`;
    picker.value = record?.serial || '';
    picker.disabled = busy || !devices.size;
    panel.querySelector('#xr-selected-dot').innerHTML = record ? dot(record.adb ? 'green' : 'red') : '';
    panel.querySelector('#xr-device-count').textContent = `${[...devices.values()].filter((device) => device.adb).length} 个已连接 · ${devices.size} 个设备`;
    panel.querySelector('#xr-add').disabled = busy;
    panel.querySelector('#xr-refresh').disabled = busy;
    panel.querySelector('#xr-install').disabled = busy || !record?.adb;
    panel.querySelector('#xr-launch').disabled = busy || !record?.adb || stateOf(record) !== 'ready';
    panel.querySelector('#xr-enter').disabled = busy || !record?.adb || stateOf(record) !== 'ready';
    panel.querySelector('#xr-connection').innerHTML = record ? `<span class="xr-connection-name">${escape(record.name)}</span>${stateLabel(record)}` : '<span class="muted">请选择目标设备</span>';
    panel.setAttribute('aria-busy', String(busy));
  }
  function render(container, api) {
    panel = container; helpers = api;
    const { back, animatePanel } = api;
    if (!navigator.usb) {
      const ua = navigator.userAgent;
      const browser = /Firefox|FxiOS/.test(ua) ? ['firefox', 'Firefox'] : /Edg/.test(ua) ? ['edge', 'Edge'] : /Chrome|Chromium|CriOS/.test(ua) ? ['chrome', 'Chrome'] : /Safari/.test(ua) ? ['safari', 'Safari'] : null;
      const insecure = !window.isSecureContext && browser && ['chrome', 'edge'].includes(browser[0]);
      const heading = insecure ? '请通过<br>HTTPS 打开页面' : '请暂时改用<br>Chromium 浏览器';
      const reason = insecure ? '请使用 HTTPS 地址重新打开此页面。' : browser && ['safari', 'firefox'].includes(browser[0]) ? `但这个特性目前不受 ${browser[1]} 支持。` : '当前浏览器环境尚未提供这个特性。';
      const logo = (name, label) => `<img class="xr-browser-logo-${name}" src="${import.meta.env.BASE_URL}browsers/${name}.svg" alt="${label}" width="80" height="80">`;
      animatePanel(container, `${back()}<div class="xr-browser-guide"><h1>配置头显设备</h1><p>${heading}</p><p>VR 遥操依赖 WebUSB，<br>${reason}</p><div class="xr-browser-switch">${browser ? logo(...browser) : '<span class="xr-browser-current">当前<br>浏览器</span>'}<span class="xr-browser-arrow" aria-hidden="true"></span><div class="xr-browser-targets">${logo('edge', 'Microsoft Edge')}${logo('chrome', 'Google Chrome')}</div></div></div>`);
      return;
    }
    animatePanel(container, `${back()}${api.demoEntry?.() || ''}<h1>配置头显设备</h1><p>通过 USB 连接 PICO、Quest 等 Android XR 头显，安装 MetalBrew XR App 后即可遥操作。</p><h3>01 新设备连接</h3><p>用数据线连接头显，打开开发者模式和 USB 调试，并在头显内允许调试。若设备被本机 ADB 占用，请先退出本机 ADB。</p><button class="xr-connect" type="button" id="xr-add">${icon('usb', 22)}通过 USB 连接</button><h3>02 设备列表</h3><div class="xr-list"><table class="xr-table"><thead><tr><th>设备 / ID</th><th>状态</th><th>App 版本</th></tr></thead><tbody id="xr-devices"></tbody></table><div class="xr-list-footer"><span id="xr-device-count"></span><button id="xr-refresh" type="button">${icon('refresh', 17)}刷新</button></div></div><h3>03 设备操作</h3><div class="xr-form"><label id="xr-device-label">目标设备</label><div class="xr-device-field"><span id="xr-selected-dot"></span><select id="xr-device" aria-labelledby="xr-device-label"></select>${icon('down', 18)}</div></div><div class="xr-buttons"><button id="xr-install" type="button">安装 / 更新头显 App</button><button id="xr-launch" type="button">启动 App</button><a class="apk-download" href="${apkURL}" download>手动下载 APK</a></div><h3>04 USB 遥操作</h3><div id="xr-connection" class="xr-connection" aria-live="polite"></div><p>首次使用此版 Playground 时，请先安装 / 更新头显 App。启动 App 并保持 USB 连接，再在头显中启用追踪。</p><button id="xr-enter" class="primary xr-entry" type="button">进入头显遥操 ${icon('arrow', 20)}</button>`, renderList);
    panel.querySelector('#xr-device').onchange = (event) => {
      selected = event.target.value;
      save();
      renderList();
    };
    panel.querySelector('#xr-add').onclick = () => operation(async () => {
      const lib = await adbLibrary();
      if (!lib.manager) throw new Error(window.isSecureContext ? '当前浏览器不支持 WebUSB，请使用桌面 Chrome 或 Edge。' : 'WebUSB 需要安全来源，请使用 HTTPS、localhost 或浏览器的内网开发白名单。');
      const device = await lib.manager.requestDevice();
      if (device) { await inspect(device); selected = device.serial; save(); }
    });
    panel.querySelector('#xr-refresh').onclick = () => operation(refresh);
    panel.querySelector('#xr-install').onclick = () => operation(async () => {
      const record = current(), lib = await adbLibrary();
      const adb = record.adb;
      await lib.install(adb, notify);
      if (record.adb !== adb) throw new Error('USB 已断开，请重新连接并检查头显 App。');
      record.installed = adb;
      await inspect(record.device);
      if (stateOf(record) !== 'ready') throw new Error('无法确认头显已安装此页面随附的 App。');
      notify('头显 App 已安装，可启动 App。');
    });
    panel.querySelector('#xr-launch').onclick = () => operation(async () => { const lib = await adbLibrary(); await lib.launch(current().adb, actions.isGrippers()); });
    panel.querySelector('#xr-enter').onclick = () => operation(start);
    initialization ??= initialize().catch((error) => { notify(error.message); });
  }
  async function start() {
    const record = current();
    if (stateOf(record) !== 'ready') throw new Error('请先安装或更新头显 App。');
    if (!actions.isReady()) throw new Error('请等待场景准备完成。');
    stop();
    const attempt = generation;
    const request = new AbortController();
    connecting = request;
    try {
      const lib = await adbLibrary();
      request.signal.throwIfAborted();
      inputGrippers = actions.isGrippers();
      await lib.launch(record.adb, inputGrippers);
      request.signal.throwIfAborted();
      const stream = await lib.openStream(record.adb, request.signal);
      if (attempt !== generation) { await stream.reader.cancel().catch(() => {}); await stream.socket.close(); return; }
      const connection = { ...stream, record };
      channel = connection;
      lastPacket = performance.now();
      rawSession = rawEpoch = undefined;
      sequence = 0;
      actions.enter({ name: record.name, serial: record.serial, connected: true, tracking: 'waiting', detail: 'USB 已连接，等待头显追踪数据' });
      actions.scale(effectiveScale(), true);
      watchPacket();
      void receive(connection);
    } catch (error) { if (error.name !== 'AbortError') throw error; }
    finally { if (connecting === request) connecting = null; }
  }
  function watchPacket() {
    statusTimer = undefined;
    const remaining = 300 - (performance.now() - lastPacket);
    if (remaining > 0) statusTimer = setTimeout(watchPacket, remaining);
    else {
      resetMapping();
      actions.status({ tracking: 'stale', detail: '等待有效追踪，机器人保持当前目标' });
    }
  }
  async function receive(connection) {
    try {
      while (channel === connection) {
        const frame = await connection.reader.readExactly(2171);
        if (channel === connection && meta) decode(frame);
      }
    } catch (error) {
      if (channel === connection) {
        stop();
        actions.status({ connected: false, tracking: 'disconnected', detail: 'USB 数据通道已断开，机器人保持当前目标；请结束遥操并重新连接' });
        notify('USB 遥操连接已断开，请检查数据线和头显 App。');
      }
    }
  }
  function decode(buffer) {
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const session = view.getUint32(0, true), seq = view.getUint32(4, true), flags = view.getUint16(16, true) & 255, epoch = view.getUint32(18, true);
    if (session !== rawSession || epoch !== rawEpoch) { resetMapping(); rawSession = session; rawEpoch = epoch; sequence = 0; }
    if (seq <= sequence) return;
    sequence = seq; lastPacket = performance.now();
    statusTimer ??= setTimeout(watchPacket, 300);
    for (let i = 0; i < 3; i++) joint(view, 22 + i * 39, nodes[i]);
    const isHands = !!(flags & HAND_TRACKING);
    const rawControllers = !isHands && !!(flags & RAW_CONTROLLERS);
    if (rawControllers) controllers.forEach((controller, side) => joint(view, skeletonOffset[side], controller));
    actions.pose?.({ head: flags & FOCUSED ? nodes[0] : null, controllers: flags & FOCUSED && rawControllers ? controllers : null, session, epoch, time: lastPacket });
    if (isHands === meta.grippers) {
      resetMapping();
      actions.status({ tracking: 'waiting', detail: `请在头显 App 中选择${meta.grippers ? '夹爪' : '灵巧手'}模式，机器人保持当前目标` });
      return;
    }
    const gesture = !!(flags & GESTURE_MODE);
    const enabled = (flags & (FOCUSED | ENABLED)) === (FOCUSED | ENABLED) && !document.hidden && !paused;
    if (meta.grippers && !rawControllers) {
      resetMapping();
      actions.status({ tracking: 'waiting', detail: '请在设备配置中安装此版 Playground 随附的头显 App' });
      return;
    }
    if (mapping === 'relative') updatePreview(flags, enabled, rawControllers);
    if (!enabled) {
      calibration = null;
      actions.status({ tracking: flags & ENABLED ? 'paused' : 'disabled', detail: '机器人保持当前目标，请启用头显追踪并保持页面可见' });
      return;
    }
    const appRelative = mapping === 'relative';
    if (!appRelative && (!tracked(nodes[0]) || (isHands && !gesture))) {
      calibration = null;
      actions.status({ tracking: 'waiting', detail: isHands ? '绝对映射请在头显 App 中选择灵巧手手势，并保持头部追踪' : '等待有效头部和原始手柄追踪' });
      return;
    }
    if (!appRelative) {
      calibration ??= [null, null];
      matrixOf(nodes[0], inverseHead).invert();
    }
    const [w, x, y, z] = nodes[0].quaternionWXYZ;
    const forwardX = 1 - 2 * (y * y + z * z), forwardY = 2 * (w * z + x * y);
    const yaw = appRelative && (nodes[0].flags & 2) && Math.hypot(forwardX, forwardY) > 1e-6 ? Math.atan2(forwardY, forwardX) : null;
    let count = 0;
    for (let side = 0; side < 2; side++) {
      const control = nodes[side + 1], offset = skeletonOffset[side];
      const wrist = appRelative ? control : isHands ? joint(view, offset + 26, handNodes[side][1]) : controllers[side];
      if (appRelative ? (wrist.flags & VALID_POSE) !== VALID_POSE : !tracked(wrist)) {
        if (calibration) calibration[side] = null;
        continue;
      }
      count++;
      if (appRelative && gesture) {
        matrixOf(wrist, target);
        position.z += anchor.z;
        target.setPosition(position).multiply(wristOffsets.hands[side]);
      } else if (appRelative) {
        const home = sceneHome[side], origin = appHome[side];
        matrixOf(wrist, inputPose);
        targetPosition.setFromMatrixPosition(home);
        targetPosition.x += position.x - origin[0];
        targetPosition.y += position.y - origin[1];
        targetPosition.z += position.z - origin[2];
        targetRotation.setFromRotationMatrix(home).premultiply(rotation);
        target.compose(targetPosition, targetRotation, unit);
      } else {
        matrixOf(wrist, relative).premultiply(inverseHead);
        position.setFromMatrixPosition(relative).multiplyScalar(effectiveScale()).add(anchor);
        relative.setPosition(position).multiply(wristOffsets[isHands ? 'hands' : 'controllers'][side]);
        position.setFromMatrixPosition(relative);
        target.copy(relative);
      }
      calibration ??= [null, null];
      if (!calibration[side]) {
        inputPose.set(...targets[side].flat());
        calibration[side] = { time: lastPacket, position: new Vector3().setFromMatrixPosition(inputPose), rotation: new Quaternion().setFromRotationMatrix(inputPose) };
      }
      const reference = calibration[side], t = Math.min(1, (lastPacket - reference.time) / (appRelative ? 600 : 5000));
      if (t < 1) {
        position.setFromMatrixPosition(target);
        rotation.setFromRotationMatrix(target);
        target.compose(targetPosition.copy(reference.position).lerp(position, t), targetRotation.copy(reference.rotation).slerp(rotation, t), unit);
      }
      actions.target(side, writeTarget(target, inputTargets[side]), yaw);
      updateHand(view, side, control, !!(flags & HAND_SKILL));
    }
    actions.status({ tracking: count ? 'enabled' : 'waiting', detail: count ? (appRelative ? (gesture ? '头显手势追踪中 · 固定 1x' : '头显相对遥操中 · 固定 1x') : '胸部绝对映射中') : '追踪已启用，等待有效双手输入' });
  }
  function updatePreview(flags, enabled, rawControllers) {
    if (!preview) return;
    if (!relativeFrame && (flags & FOCUSED) && tracked(nodes[0])) relativeFrame = matrixOf(nodes[0], new Matrix4()).invert();
    for (let side = 0; side < 2; side++) {
      const raw = controllers[side];
      const valid = !!(rawControllers && relativeFrame && (flags & FOCUSED) && tracked(raw));
      if (valid) matrixOf(raw, inputPose).premultiply(relativeFrame);
      preview.input(side, inputPose, valid && enabled && !!(nodes[side + 1].flags & HELD), valid, raw.position);
    }
  }
  function updateHand(view, side, control, skillOutput) {
    if (meta.grippers) {
      if (!(control.axesSupported & 2)) return;
      gripTargets[side][0] = Math.max(0, Math.min(1, control.axes[2])) * .9;
      actions.hand(side, gripTargets[side]);
      return;
    }
    const points = handNodes[side], start = skeletonOffset[side];
    joint(view, start + 26, points[1]);
    if ((points[1].flags & 207) !== 79) return;
    for (const chain of fingerChains) for (const i of chain) {
      joint(view, start + i * 26, points[i]);
      if ((points[i].flags & 138) !== 10) return;
    }
    const limits = meta.hand_limits[side];
    if (skillOutput) {
      const [x, y, pinch, wrap] = control.axes;
      actions.hand(side, handSkill(side, { pinch, wrap, thumb: [x, y] }, limits));
    } else actions.hand(side, retarget(points, side, limits, handTargets[side]));
  }
  function retarget(nodes, side, limits, result) {
    const q = nodes[1].quaternionWXYZ, mirror = side ? 1 : -1;
    inverseWrist.set(q[1], q[2], q[3], q[0]).normalize().invert();
    for (let finger = 0; finger < fingerChains.length; finger++) {
      const chain = fingerChains[finger];
      const base = nodes[chain[0]].quaternionWXYZ;
      previousBone.set(base[1], base[2], base[3], base[0]).normalize();
      handRotation.copy(inverseWrist).multiply(previousBone).normalize();
      const { x, y, z, w } = handRotation;
      const curl = Math.atan2(2 * (w * y - x * z), 1 - 2 * (x * x + y * y));
      const spread = mirror * Math.atan2(2 * (w * z - x * y), 1 - 2 * (x * x + z * z));
      result[finger * 4] = finger ? curl : spread - .7;
      result[finger * 4 + 1] = finger ? spread : curl;
      for (let i = 1; i < chain.length; i++) {
        const bone = nodes[chain[i]].quaternionWXYZ;
        nextBone.set(bone[1], bone[2], bone[3], bone[0]).normalize();
        handRotation.copy(previousBone).invert().multiply(nextBone).normalize();
        result[finger * 4 + i + 1] = Math.atan2(2 * handRotation.w * handRotation.y, handRotation.w ** 2 - handRotation.y ** 2);
        previousBone.copy(nextBone);
      }
    }
    for (let i = 0; i < 20; i++) result[i] = Math.max(limits[i][0], Math.min(limits[i][1], result[i]));
    return result;
  }
  function stop() {
    generation++;
    connecting?.abort(); connecting = null;
    clearTimeout(statusTimer);
    statusTimer = undefined;
    const previous = channel;
    channel = null;
    inputGrippers = undefined;
    if (previous) {
      void previous.reader.cancel().catch(() => {});
      void previous.socket.close().catch(() => {});
    }
    resetMapping(); disposePreview();
    actions.scale(effectiveScale(), false);
  }
  const onVisibility = () => { if (document.hidden) resetMapping(); };
  document.addEventListener('visibilitychange', onVisibility);
  return {
    render, stop, get connected() { return !!channel; },
    get scale() { return scale; },
    get mapping() { return mapping; },
    setMapping(value) {
      if (!['relative', 'absolute'].includes(value) || value === mapping) return mapping;
      mapping = value; saveMappingMode(mapping); resetMapping(); disposePreview();
      actions.scale(effectiveScale(), !!channel);
      actions.status({ tracking: 'waiting', detail: mapping === 'relative' ? '在头显中启用追踪，按住侧扳机拖动' : '等待有效追踪后，以胸部为参考平滑接入' });
      return mapping;
    },
    async mountPreview(container) {
      if (container === previewContainer) return;
      disposePreview();
      if (!container || mapping !== 'relative' || !channel) return;
      previewContainer = container;
      const attempt = previewGeneration;
      try {
        const { createXRPreview } = await import('./xr-preview.js');
        if (attempt !== previewGeneration) return;
        const view = await createXRPreview(container, previewDownloads);
        if (attempt !== previewGeneration) { view?.dispose(); return; }
        preview = view;
        for (let side = 0; side < 2; side++) if (actualValid[side]) preview?.actual(side, actual[side]);
      } catch (error) { if (attempt === previewGeneration && error.name !== 'AbortError') notify('手柄预览加载失败：' + error.message); }
    },
    setScale(value) {
      const next = teleopScale(value);
      if (next === scale) return scale;
      scale = next;
      actions.scale(effectiveScale(), !!channel);
      return scale;
    },
    reference() {
      calibration = null;
      actions.status({ tracking: 'waiting', detail: '零点重置中，等待有效追踪后以胸部为参考平滑接入' });
    },
    hold: resetMapping,
    setScene(value, currentTargets) {
      meta = value; targets = currentTargets; resetMapping(); actualValid.fill(false); paused = false;
      if (meta) {
        sceneHome.forEach((pose, side) => pose.set(...meta.targets[side].flat()));
        anchor.fromArray(meta.head_position); anchor.z -= 0.35;
        wristOffsets = Object.fromEntries(Object.entries(meta.wrist_offsets).map(([key, poses]) => [key, poses.map((pose) => new Matrix4().set(...pose.flat()))]));
        if (channel && inputGrippers !== meta.grippers) {
          const connection = channel, grippers = meta.grippers;
          inputGrippers = grippers;
          actions.status({ tracking: 'waiting', detail: '正在切换头显末端输入，等待有效追踪' });
          void adbLibrary().then((lib) => {
            if (channel === connection && meta?.grippers === grippers) return lib.launch(connection.record.adb, grippers);
          }).catch((error) => {
            if (channel !== connection) return;
            stop();
            actions.status({ connected: false, tracking: 'disconnected', detail: '头显输入模式切换失败，请重新进入遥操' });
            notify(error.message);
          });
        }
      }
    },
    updateTargets(value) { targets = value; },
    updateFrame(frame) {
      if (!meta) return;
      for (let side = 0; side < 2; side++) {
        const body = meta.render_bodies?.[meta.wrists[side]] ?? meta.wrists[side], offset = body * 7, poses = frame.poses;
        actual[side].compose(position.fromArray(poses, offset), rotation.set(poses[offset + 4], poses[offset + 5], poses[offset + 6], poses[offset + 3]), unit);
        actualValid[side] = true;
        preview?.actual(side, actual[side]);
      }
      if (paused !== !!frame.status.paused) { paused = !!frame.status.paused; resetMapping(); }
    },
    dispose() {
      disposed = true;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      observer?.stop();
      devices.forEach((device) => { if (device.adb) void device.adb.close().catch(() => {}); });
    },
  };
}

let usb;
function adbLibrary() {
  return usb ??= Promise.all([
    import('@yume-chan/adb'), import('@yume-chan/adb-daemon-webusb'),
    import('@yume-chan/adb-credential-web'), import('@yume-chan/android-bin'), import('./xr-stream.js'),
  ]).then(([{ Adb, AdbDaemonTransport }, { AdbDaemonWebUsbDeviceManager }, { default: AdbWebCredentialStore }, { PackageManager }, { openXRStream }]) => {

    const packageName = 'com.metalbrew.teleop.openxr';
    const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
    const credentials = new AdbWebCredentialStore('MetalBrew Playground Lite');
    async function connectUSB(device) {
      const connection = await device.connect();
      try {
        const transport = await AdbDaemonTransport.authenticate({ serial: device.serial, connection, credentialStore: credentials });
        return new Adb(transport);
      } catch (error) {
        await connection.writable.abort().catch(() => {});
        throw error;
      }
    }
    async function shell(adb, command) {
      const service = adb.subprocess.shellProtocol;
      if (!service) throw new Error('设备不支持所需的 ADB shell 协议，请更新头显系统。');
      const result = await service.spawnWaitText(command);
      if (result.exitCode !== 0) throw new Error(result.stderr || result.stdout || `ADB 操作失败 (${result.exitCode})`);
      return result.stdout.trim();
    }
    async function install(adb, progress) {
      progress('正在按需下载头显 App…');
      const response = await fetch(apkURL);
      if (!response.ok) throw new Error('头显 APK 尚未准备好，请先构建头显 App。');
      const blob = await response.blob();
      progress('正在安装，请在头显内确认授权…');
      try { await new PackageManager(adb).installStream(blob.size, blob.stream()); }
      catch (error) {
        if (/INSTALL_FAILED_(UPDATE_INCOMPATIBLE|VERSION_DOWNGRADE)/.test(error.message)) throw new Error('Android 拒绝覆盖已安装的 App。请在头显中卸载 MetalBrew XR 后重新安装；卸载会清除 App 本地设置。', { cause: error });
        throw error;
      }
    }
    async function launch(adb, grippers) {
      const output = await shell(adb, `am start -W -n ${packageName}/com.metalbrew.teleop.TeleopActivity --ei input_mode ${grippers ? 0 : 3}`);
      if (/Error|Exception/.test(output)) throw new Error(output);
    }
    const openStream = (adb, signal) => openXRStream(adb, app.protocol, signal);

    return { packageName, manager, connectUSB, shell, install, launch, openStream };
  });
}
