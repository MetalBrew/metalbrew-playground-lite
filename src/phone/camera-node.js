import Rotate from '@icon-park/svg/es/icons/RotateOne';
import Camera from '@icon-park/svg/es/icons/Camera';
import Monitor from '@icon-park/svg/es/icons/Monitor';
import Viewfinder from '@icon-park/svg/es/icons/Viewfinder';
import Tag from '@icon-park/svg/es/icons/Tag';
import { sessionEndButton } from '../teleop/controls.js';
import { toggleField } from '../ui/toggle-field.js';
import { createMobileShell } from './mobile-shell.js';
import { phoneDeviceName } from './pairing.js';
import { publishCameras } from './camera-publisher.js';
import { cameraInputs, watchVideo } from '../sim2real/browser-camera.js';
import { openCamera } from '../vision/camera-access.js';
import { cameraError, stopStream } from '../gesture/camera.js';
import { bindCameraPreview, cameraPreview } from '../gesture/camera-preview.js';
import { calibrateCamera } from '../gesture/focal-calibration.js';
import { horizontalFov } from '../gesture/camera-geometry.js';
import { locale, msg } from '../locales/index.js';
import { button, element } from '../ui/controls.js';
import { renderGlyph } from '../ui/lite-icons.js';
import './camera-node.css';

const t = (zh, en) => (locale === 'zh' ? zh : en);
const root = document.querySelector('#phone-app');
document.title = t('摄像机节点', 'Camera node') + ' – Lite';
createMobileShell(
  root,
  `
<main class="camera-hub">
  <aside>
    <div class="camera-session">
      <output aria-live="polite"><span></span><b hidden title="${t('配对码', 'Pairing code')}"></b></output>
      <button class="primary" data-start hidden>${t('重新连接', 'Reconnect')}</button>
      ${sessionEndButton(msg.createMode.end, 'data-stop hidden')}
    </div>
    <fieldset class="camera-picker" hidden>
      <label>${renderGlyph(Monitor, 18)}<input name="node" aria-label="${t('设备名称', 'Device name')}" placeholder="${t('设备名称', 'Device name')}"></label>
      <header>${t('共享镜头', 'Share cameras')}<b aria-live="polite"></b></header>
      <div></div>
    </fieldset>
  </aside>
  <div class="camera-previews">
    <div class="lens-empty">${renderGlyph(Camera, 56, { strokeWidth: 2 })}<span>${t('暂无相机画面', 'No camera preview')}</span></div>
  </div>
</main>`,
);
const hub = root.querySelector('main'),
  list = hub.querySelector('fieldset'),
  choices = list.querySelector('div'),
  count = list.querySelector('b'),
  previews = hub.querySelector('.camera-previews'),
  empty = previews.querySelector('.lens-empty'),
  start = hub.querySelector('[data-start]'),
  stop = hub.querySelector('[data-stop]'),
  status = hub.querySelector('output span'),
  codeDisplay = hub.querySelector('output b');
const deviceName = /Mobile|Android|iPad|iPhone|Harmony/i.test(navigator.userAgent)
  ? phoneDeviceName()
  : t('电脑', 'Computer');
list.elements.node.value = deviceName;
const alphabet = '0123456789';
const cameras = new Map();
let session, code, notify;

function display(message, value) {
  status.textContent = message;
  codeDisplay.hidden = !value;
  if (!value) return codeDisplay.replaceChildren();
  if (codeDisplay.textContent === value) return;
  codeDisplay.replaceChildren(
    ...Array.from(value, (char, i) => {
      const slot = element('span', '', char);
      const index = alphabet.indexOf(char);
      slot.dataset.strip = Array.from({ length: 4 }, (_, k) => alphabet.at(index + k - 4)).join('\n');
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        slot.animate([{ transform: 'translateY(400%)' }, { transform: 'none' }], {
          duration: 220 + i * 50,
          easing: 'ease-out',
        });
      return slot;
    }),
  );
}

function reset(message = msg.mobile.ended) {
  session?.abort();
  session = code = notify = stop.onclick = null;
  for (const camera of cameras.values()) camera.release();
  choices.replaceChildren();
  previews.replaceChildren(empty);
  list.hidden = stop.hidden = true;
  list.disabled = start.hidden = false;
  hub.classList.remove('connected');
  display(message);
}
window.addEventListener('pagehide', () => reset());

function ready() {
  return (
    cameras.size &&
    [...cameras.values()].every((c) => c.ready && !c.track.muted && c.input.validity.valid && !c.sampling)
  );
}
function update() {
  count.textContent = t(`已选 ${cameras.size} 台`, `${cameras.size} selected`);
  previews.dataset.count = cameras.size;
  if (!session || list.disabled) return;
  if (!cameras.size) display(t('请选择镜头', 'Select a camera'));
  else if ([...cameras.values()].some((camera) => !camera.input.validity.valid))
    display(t('视场角需在 1° 到 179° 之间', 'Enter a FOV from 1° to 179°'));
  else if (!ready()) display(t('正在准备镜头', 'Preparing camera'));
  else if (code) display(t('配对码', 'Pairing code'), code);
  else display(msg.common.connecting);
}

function add(device, i, initial) {
  const label = device.label || t('相机 ', 'Camera ') + (i + 1);
  choices.insertAdjacentHTML('beforeend', toggleField('lens', '', { icon: renderGlyph(Camera, 18) }));
  const choice = choices.lastElementChild;
  const toggle = choice.querySelector('input');
  choice.querySelector('span').textContent = choice.title = label;
  toggle.setAttribute('aria-label', label);
  const warning = element('small', '');
  warning.role = 'status';
  choices.append(warning);

  const row = element('article', '');
  row.hidden = true;
  const rotateTitle = t('顺时针旋转 90°', 'Rotate clockwise 90°');
  row.innerHTML = `${cameraPreview({ label: t('相机预览', 'Camera preview') })}
  <div class="lens-options">
    <label class="camera-note">${renderGlyph(Tag, 16)}<input type="text" placeholder="${msg.camera.notePlaceholder}" aria-label="${t('镜头备注', 'Camera note')}"></label>
    <label class="camera-fov" title="${t('垂直视场角', 'Vertical field of view')}"><span>FOV</span><input type="number" aria-label="${t('垂直视场角', 'Vertical field of view')}" step="any" min="1" max="179" placeholder="FOV">°</label>
  </div><small role="status"></small>`;
  const frame = row.querySelector('.gesture-preview');
  const caption = element('span', 'lens-caption', label);
  const rotate = button(rotateTitle, Rotate);
  rotate.dataset.rotate = '';
  const estimate = button(t('自动估算视场角', 'Estimate FOV'), Viewfinder);
  estimate.dataset.estimate = '';
  row.querySelector('.lens-options').append(estimate, rotate);
  frame.append(caption);
  previews.append(row);
  const [note, input] = row.querySelectorAll('input'),
    hint = row.querySelector('small');
  let calibration, timer, preview, unwatch;
  let angle = 0;
  function stopEstimate() {
    clearInterval(timer);
    calibration?.stop();
    calibration = null;
    camera.sampling = estimate.disabled = false;
    update();
  }
  const camera = {
    name: 'camera' + (i + 1),
    label,
    input,
    get rotation() {
      return angle % 360;
    },
    get note() {
      return note.value.trim();
    },
    get fov() {
      return input.value ? input.valueAsNumber : null;
    },
    showConnected(connected) {
      caption.textContent = (connected && camera.note) || label;
      caption.title = label;
      note.parentElement.hidden = connected;
      if (connected) note.parentElement.before(caption);
      else frame.append(caption);
    },
    release() {
      camera.showConnected(false);
      cameras.delete(camera.name);
      camera.ready = toggle.checked = false;
      row.hidden = true;
      warning.textContent = hint.textContent = '';
      if (camera.track) {
        camera.track.onended = camera.track.onmute = camera.track.onunmute = null;
        camera.track.stop();
        camera.track = null;
      }
      stopEstimate();
      unwatch?.();
      preview?.dispose();
      if (preview) {
        preview.video.onresize = null;
        preview.video.srcObject = null;
      }
    },
  };
  function orientation() {
    const { videoWidth: w, videoHeight: h } = preview.video;
    const aspect = camera.rotation % 180 ? h / w : w / h;
    if (!w || !h || aspect === camera.aspect) return;
    const portrait = aspect < 1;
    frame.classList.toggle('portrait', portrait);
    if (camera.aspect && camera.fov && input.validity.valid && portrait !== camera.aspect < 1) {
      const focal = 0.5 / Math.tan((camera.fov * Math.PI) / 360);
      input.value = horizontalFov(focal * aspect).toFixed(1);
    }
    camera.aspect = aspect;
    if (camera.sampling) {
      stopEstimate();
      hint.textContent = '';
    }
    sendRotation();
  }
  function sendRotation() {
    const { name, rotation, fov } = camera;
    notify?.({ event: 'camera-rotation', name, rotation, fov });
  }
  rotate.onclick = () => {
    angle += 90;
    const media = frame.querySelector('.gesture-preview-media');
    media.style.rotate = angle + 'deg';
    media.classList.toggle('quarter-turn', !!(camera.rotation % 180));
    const before = camera.aspect;
    orientation();
    if (before === camera.aspect) sendRotation();
  };
  estimate.onclick = () => {
    const { video } = preview;
    const { videoWidth: w, videoHeight: h } = video;
    if (!w || !h) return;
    camera.sampling = estimate.disabled = true;
    update();
    hint.textContent = t('保持稳定，对准有直线的场景…', 'Hold still facing straight edges…');
    calibration = calibrateCamera(w, h, ({ state, result }) => {
      if (state === 'sampling') return;
      stopEstimate();
      if (result)
        input.value = horizontalFov(result.focalLength * (camera.rotation % 180 ? 1 : w / h)).toFixed(1);
      hint.textContent = result
        ? t('估算完成', 'Estimated')
        : t('请重试或手动输入', 'Retry or enter manually');
      update();
    });
    timer = setInterval(() => calibration.sample(video, performance.now()), 100);
  };
  input.oninput = () => {
    stopEstimate();
    hint.textContent = '';
  };
  const limited = t('设备不支持同时打开这些镜头', 'These cameras may not work together.');
  async function open(stream) {
    toggle.checked = toggle.disabled = true;
    warning.textContent = '';
    cameras.set(camera.name, camera);
    update();
    try {
      const media = stream ?? (await openCamera({ ...device, native: true }));
      if (!row.isConnected) return stopStream(media);
      row.hidden = false;
      preview = bindCameraPreview(frame);
      const { video } = preview;
      video.srcObject = media;
      const track = (camera.track = media.getVideoTracks()[0]);
      track.onmute = track.onunmute = () => {
        warning.textContent = track.muted ? (cameras.size > 1 ? limited : msg.robot.offline) : '';
        update();
      };
      track.onended = () => {
        notify?.({ event: 'camera-ended', name: camera.name });
        camera.release();
        if (list.disabled && !cameras.size) reset(msg.robot.offline);
        else warning.textContent = msg.robot.offline;
      };
      await video.play();
      if (camera.track !== track) return;
      orientation();
      video.onresize = orientation;
      unwatch = watchVideo(video, preview.showFrame);
      preview.state('live');
      camera.ready = true;
      track.onmute();
    } catch (e) {
      if (!row.isConnected || !cameras.has(camera.name)) return;
      camera.release();
      warning.textContent = cameras.size && e.name === 'NotReadableError' ? limited : cameraError(e);
    } finally {
      toggle.disabled = false;
      update();
    }
  }
  toggle.onchange = () => (toggle.checked ? open() : camera.release());
  if (initial) void open(initial);
}

async function connect() {
  const controller = (session = new AbortController());
  start.hidden = true;
  display(msg.camera.opening);
  let stream;
  try {
    stream = await openCamera({ native: true });
    const devices = await cameraInputs();
    if (controller.signal.aborted) return stopStream(stream);
    const [track] = stream.getVideoTracks();
    const index = Math.max(
      0,
      devices.findIndex((d) => d.deviceId === track.getSettings().deviceId),
    );
    if (!devices.length) devices.push({ label: track.label });
    list.hidden = false;
    devices.forEach((d, i) => add(d, i, index === i ? stream : null));
    while (!controller.signal.aborted) {
      await publishCameras(cameras, controller.signal, {
        ready(value) {
          code = value;
          update();
        },
        claim() {
          if (!ready()) throw Error(msg.robot.offline);
          list.disabled = true;
          for (const field of previews.querySelectorAll('input,[data-estimate]')) field.disabled = true;
          for (const hint of previews.querySelectorAll('small')) hint.textContent = '';
          display(msg.common.connecting);
          return list.elements.node.value.trim() || deviceName;
        },
        connected(send, end) {
          stop.onclick = () => end();
          notify = send;
          stop.hidden = false;
          hub.classList.add('connected');
          for (const camera of cameras.values()) camera.showConnected(true);
          display(msg.common.connected);
        },
      });
      if (controller.signal.aborted) return;
      code = notify = stop.onclick = null;
      stop.hidden = true;
      list.disabled = false;
      hub.classList.remove('connected');
      for (const camera of cameras.values()) camera.showConnected(false);
      for (const field of previews.querySelectorAll('input,[data-estimate]')) field.disabled = false;
      update();
    }
  } catch (e) {
    stopStream(stream);
    if (!controller.signal.aborted) reset(cameraError(e));
  }
}
start.onclick = connect;
void connect();
