import { app } from '../../src/main.js';
import observer from 'virtual:playground-observer';
import { manifest } from '../../src/scenes/downloads.js';
import { modelResources } from '../../src/scenes/resources.js';
import { entries } from '../../src/scenes/index.js';
import { recordingSpecs } from './specs.js';
import './recorder.css';

document.body.classList.add('is-recorder');
const recordable = entries.filter(({ id }) => recordingSpecs.has(id));
const assetVersion = (key) => new URL(manifest[key].url).searchParams.get('asset');
function collectBuffers(value, buffers) {
  if (ArrayBuffer.isView(value)) {
    buffers.add(value.buffer);
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) collectBuffers(child, buffers);
  }
}
const panel = document.createElement('section');
panel.className = 'record-tool glass panel';
panel.innerHTML = `<h1>XR 演示录制</h1><p>连接头显后开始录制。按仿真时间保存全场景轨迹，导出的文件可交给开发者整合。</p><label>录制场景<select>${recordable.map((scene) => `<option value="${scene.id}">${scene.title}</option>`).join('')}</select></label><div class="record-actions"><button type="button" class="record-setup">连接头显</button><button type="button" class="record-start primary" disabled>开始录制</button><button type="button" class="record-stop" disabled>停止录制</button></div><output role="status" aria-live="polite">等待场景准备完成</output><a class="record-download" hidden download>下载录制数据</a>`;
document.body.append(panel);
const picker = panel.querySelector('select'),
  status = panel.querySelector('output'),
  start = panel.querySelector('.record-start'),
  stop = panel.querySelector('.record-stop'),
  download = panel.querySelector('a'),
  catalog = document.querySelector('.catalog');
let capture = null,
  tracking = null,
  url = null,
  exporting = false,
  exportError = false;
function message(value) {
  if (status.value !== value) status.value = value;
}
function lock(value) {
  picker.disabled = value;
  catalog.inert = value;
  panel.querySelector('.record-setup').disabled = value;
  stop.disabled = !value;
}
picker.value = new URLSearchParams(location.search).get('scene') || recordable[0].id;
picker.onchange = () => app.select(picker.value);
panel.querySelector('.record-setup').onclick = () => app.ui.setMethod('vr-setup');
start.onclick = () => {
  if (
    !app.ready ||
    !recordingSpecs.has(app.scene) ||
    !app.xr.connected ||
    !tracking ||
    performance.now() - tracking.time > 500
  )
    return;
  const key = modelResources(app.modelName)[0];
  capture = {
    version: 1,
    scene: app.scene,
    model: app.modelName,
    modelVersion: assetVersion(key),
    coordinates: 'teleop-z-up-wxyz',
    frames: [],
    bytes: 0,
    start: null,
  };
  const parameters = recordingSpecs.get(capture.scene).captureParameters?.(app, capture.model, assetVersion);
  if (parameters) capture.sceneParameters = parameters;
  download.hidden = true;
  exportError = false;
  lock(true);
  start.disabled = true;
  message('录制中…');
};
async function finish(reason = '') {
  const data = capture;
  capture = null;
  if (!data) return;
  exporting = true;
  stop.disabled = true;
  const worker = new Worker(new URL('./encode-worker.js', import.meta.url), { type: 'module' });
  try {
    if (data.frames.length < 2) throw new Error('录制时间太短，请重新录制。');
    delete data.bytes;
    delete data.start;
    message('正在压缩录制数据…');
    const blob = await new Promise((resolve, reject) => {
      worker.onerror = (event) => reject(new Error(event.message));
      worker.onmessage = ({ data }) =>
        data.type === 'error' ? reject(new Error(data.message)) : resolve(data.blob);
      const buffers = new Set();
      for (const frame of data.frames) collectBuffers(frame, buffers);
      worker.postMessage({ recording: data }, [...buffers]);
    });
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    download.href = url;
    download.download = `${data.scene}-${new Date().toISOString().replace(/[:.]/g, '-')}.mbxr`;
    download.hidden = false;
    message(
      `${reason ? reason + '\n' : ''}已保存 ${data.frames.length} 帧 · ${data.frames.at(-1).t.toFixed(1)} 秒 · ${(blob.size / 1048576).toFixed(1)} MB`,
    );
    download.click();
  } catch (error) {
    exportError = true;
    message(error.message);
  } finally {
    worker.terminate();
    exporting = false;
    lock(false);
  }
}
stop.onclick = () => void finish();
const pose = (node) => (node && (node.flags & 79) === 79 ? [...node.position, ...node.quaternionWXYZ] : null);
const unsubscribe = observer.subscribe((frame, input) => {
  tracking = input;
  if (!capture) return;
  if (app.scene !== capture.scene || app.modelName !== capture.model) {
    void finish('场景已切换，录制已停止。');
    return;
  }
  capture.start ??= frame.status.time;
  const t = frame.status.time - capture.start;
  const previous = capture.frames.at(-1);
  if (t > 600) {
    void finish('已达到单次录制上限。');
    return;
  }
  if (previous && t < previous.t - 0.001) {
    void finish('仿真时间已重置，录制已停止。');
    return;
  }
  if (previous && t - previous.t < 1 / 30) return;
  const fresh = input && performance.now() - input.time < 500;
  const item = {
    t,
    poses: frame.poses.slice(),
    qpos: frame.qpos.slice(),
    skins: frame.skins.map((skin) => skin.slice()),
    field: frame.field ? { geom: frame.field.geom, values: frame.field.values.slice() } : null,
    status: structuredClone(frame.status),
    head: fresh ? pose(input.head) : null,
    controllers: [0, 1].map((side) => (fresh ? pose(input.controllers?.[side]) : null)),
    origin: fresh ? `${input.session}:${input.epoch}` : null,
  };
  capture.frames.push(item);
  const buffers = new Set();
  collectBuffers(item, buffers);
  for (const buffer of buffers) capture.bytes += buffer.byteLength;
  if (t >= 600 || capture.bytes >= 128 * 1048576) void finish('已达到单次录制上限。');
});
const timer = setInterval(() => {
  start.disabled =
    exporting ||
    !!capture ||
    !app.ready ||
    !recordingSpecs.has(app.scene) ||
    !app.xr.connected ||
    !tracking ||
    performance.now() - tracking.time > 500;
  if (capture) {
    message(`正在录制 · ${(capture.frames.at(-1)?.t || 0).toFixed(1)} 秒 · ${capture.frames.length} 帧`);
    if (!app.xr.connected) void finish('USB 连接已断开，录制已停止。');
  } else if (download.hidden && !exporting && !exportError)
    message(
      !app.ready
        ? '等待场景准备完成'
        : !recordingSpecs.has(app.scene)
          ? '请选择可录制的场景。'
          : !app.xr.connected
            ? '场景已准备，请连接头显并进入遥操。'
            : start.disabled
              ? '等待头显的有效追踪数据…'
              : '头显已连接，可以开始录制。',
    );
  if (!capture) picker.value = recordingSpecs.has(app.scene) ? app.scene : '';
}, 250);
window.addEventListener(
  'pagehide',
  () => {
    clearInterval(timer);
    unsubscribe();
    if (url) URL.revokeObjectURL(url);
  },
  { once: true },
);
