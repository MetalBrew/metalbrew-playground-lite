import Close from '@icon-park/svg/es/icons/Close';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import { button, element } from '../../ui/controls.js';
import { bindDialog } from '../../ui/dialog.js';
import { lensName } from '../../ui/camera-info.js';
import { locale, msg } from '../../locales/index.js';
import './references.css';

const t = (zh, en) => (locale === 'zh' ? zh : en);

function paint(canvas, source, marks) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, width, height);
  const unit = Math.max(2, Math.min(width, height) / 250);
  ctx.font = `bold ${unit * 5}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [i, { point, box }] of marks.entries()) {
    const [x, y] = box ?? point;
    const radius = unit * 4;
    ctx.beginPath();
    if (box) ctx.rect(...box);
    else ctx.arc(x, y, unit * 2, 0, Math.PI * 2);
    ctx.lineWidth = unit * 1.8;
    ctx.strokeStyle = '#10141d';
    ctx.stroke();
    ctx.lineWidth = unit;
    ctx.strokeStyle = '#ffe14c';
    ctx.stroke();
    const cx = Math.min(width - radius, Math.max(radius, x + (box ? 0 : radius * 1.5)));
    const cy = Math.min(height - radius, y < radius * 2 ? y + radius * 1.5 : y - radius * 1.5);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe14c';
    ctx.fill();
    ctx.lineWidth = unit / 2;
    ctx.strokeStyle = ctx.fillStyle = '#10141d';
    ctx.stroke();
    ctx.fillText(String(i + 1), cx, cy);
  }
}

export function captureReferences({ live, binding, file, history, signal, previous }) {
  const dialog = element('dialog', 'rua-capture cr-dialog');
  const header = element('header', '');
  const source = element('select', '');
  const title = t('截图标注', 'Capture & mark');
  dialog.setAttribute('aria-label', title);
  source.setAttribute('aria-label', t('画面来源', 'Source'));
  const refresh = button(t('重新截图', 'Recapture'), Refresh, load);
  header.append(source, refresh, button(msg.createMode.cancel, Close, cancel));
  const area = element('div', 'rua-capture-area');
  const canvas = element('canvas', '');
  const error = element('span', '');
  error.role = 'status';
  area.append(canvas, error);
  const help = element('div', 'rua-capture-help', t('点选或拖框，先选物体，再选目标。可直接添加整张图。', 'Tap or drag a box. Select the object first, then its target. Leave unmarked for the whole image.'));
  const footer = element('footer', '');
  const undo = button(t('撤销', 'Undo'), null, () => { marks.pop(); draw(); });
  const crop = button(t('仅截框内', 'Crop only'), null, () => save(true));
  const more = button(t('再截一帧', 'Keep frame'), null, () => save(false, true));
  const done = button(t('添加', 'Add'), null, () => {
    if (video && frames.at(-1)?.reference.seconds === video.currentTime && !marks.length) close(frames);
    else save(false);
  });
  done.classList.add('primary');
  footer.append(undo, crop, more, done);
  const modal = bindDialog(dialog, cancel);
  const video = file?.type.startsWith('video/') && element('video', '');
  const timeline = element('div', 'rua-frame-time');
  const seek = element('input', '');
  const time = element('output', '');
  const frames = [], marks = [], sources = [];
  let original, reference, start, resolve, url, revision = 0;
  function add(label, info, read) {
    source.add(new Option(label, sources.length));
    sources.push({ info, read });
  }
  if (file) {
    add(previous?.name ?? file.name ?? title, previous ?? { kind: video ? 'video' : 'photo', name: file.name }, () => createImageBitmap(file));
    source.disabled = true;
  } else {
    const { cameraNodes, stage } = live;
    if (binding.backend === 'sim') add(t('当前场景', 'Scene'), { kind: 'scene' }, () => {
      stage.renderFrame();
      return createImageBitmap(stage.renderer.domElement);
    });
    for (const camera of cameraNodes.mounted().filter(c => c.robot === binding.id)) {
      add(lensName(camera.key), { kind: 'onboard', camera: camera.key, robot: binding.id }, () => cameraNodes.snapshot(camera.id, binding.id));
    }
    for (const { id, note } of cameraNodes.visible(binding.id)) {
      add(note || id, { kind: 'external', camera: id }, () => cameraNodes.snapshot(id, binding.id));
    }
    for (const [i, image] of history.entries()) {
      add(t(`对话图片 ${i + 1}（从新到旧）`, `Chat image ${i + 1} (newest first)`), { kind: 'history' }, () => createImageBitmap(image));
    }
  }
  function close(result) {
    revision++;
    signal.removeEventListener('abort', cancel);
    original?.close();
    if (url) {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
    modal.close({ remove: true }).then(() => resolve(result));
  }
  function cancel() { close([]); }
  function waiting(message) {
    error.textContent = message;
    canvas.hidden = undo.disabled = done.disabled = more.disabled = true;
    crop.hidden = true;
  }
  function draw() {
    paint(canvas, original, marks);
    undo.disabled = !marks.length;
    crop.hidden = marks.length !== 1 || !marks[0].box;
  }
  async function load() {
    const version = ++revision;
    waiting(t('正在截取…', 'Capturing…'));
    const selected = sources[source.selectedIndex];
    try {
      if (!selected) throw Error(t('没有可用画面', 'No available source'));
      const shot = await (video ? createImageBitmap(video) : selected.read());
      if (version !== revision) return shot.close();
      original?.close();
      original = shot;
      reference = { capturedAt: new Date().toISOString(), ...selected.info };
      if (video) reference.seconds = video.currentTime;
      canvas.width = shot.width;
      canvas.height = shot.height;
      start = null;
      marks.length = 0;
      if (previous?.marks) marks.push(...previous.marks);
      error.textContent = '';
      canvas.hidden = done.disabled = more.disabled = false;
      draw();
    } catch (e) {
      if (version === revision) waiting(e.message);
    }
  }
  function point(e) {
    const rect = canvas.getBoundingClientRect();
    const pixel = (v, size) => Math.min(size - 1, Math.max(0, Math.floor(v * size)));
    return [pixel((e.clientX - rect.left) / rect.width, canvas.width), pixel((e.clientY - rect.top) / rect.height, canvas.height)];
  }
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    start = point(e);
    marks.push({ point: start });
    draw();
  };
  canvas.onpointermove = e => {
    if (!start || !canvas.hasPointerCapture(e.pointerId)) return;
    const [x, y] = point(e), [u, v] = start;
    marks[marks.length - 1] = Math.hypot(x - u, y - v) * canvas.clientWidth / canvas.width < 6
      ? { point: start }
      : { box: [Math.min(x,u), Math.min(y,v), Math.abs(x-u)+1, Math.abs(y-v)+1] };
    draw();
  };
  canvas.onpointerup = e => { canvas.onpointermove(e); if (e.isPrimary) start = null; };
  canvas.onpointercancel = e => { if (start && e.isPrimary) { start = null; marks.pop(); draw(); } };
  async function save(only, keep = false) {
    const info = { ...reference, marks: marks.slice() };
    let output = canvas;
    if (only) {
      const [x, y, w, h] = marks[0].box;
      info.originalSize ??= [canvas.width, canvas.height];
      info.crop = [x + (info.crop?.[0] ?? 0), y + (info.crop?.[1] ?? 0), w, h];
      delete info.marks;
      output = element('canvas', '');
      output.width = w;
      output.height = h;
      output.getContext('2d').drawImage(original, x,y,w,h,0,0,w,h);
    }
    const version = revision;
    dialog.inert = true;
    const encode = image => new Promise(resolve => image.toBlob(resolve, 'image/jpeg', .94));
    const blob = await encode(output);
    if (version !== revision) return;
    let clean;
    if (!only && marks.length) {
      if (file && !video) clean = file;
      else {
        paint(canvas, original, []);
        clean = await encode(canvas);
        if (version !== revision) return;
      }
    }
    dialog.inert = false;
    if (!blob) return waiting(msg.notebook.encodingFailed);
    const name = 'capture-' + (frames.length + 1) + '.jpg';
    frames.push({ file: new File([blob], name, { type: blob.type }), original: clean, reference: info });
    if (!keep) return close(frames);
    marks.length = 0;
    draw();
    help.textContent = t(`已保留 ${frames.length} 帧，拖动时间轴选择下一帧。`, `${frames.length} saved. Scrub to the next frame.`);
  }
  source.onchange = load;
  refresh.hidden = !!file;
  more.hidden = !video;
  dialog.append(header, area, timeline, help, footer);
  const result = new Promise(r => { resolve = r; });
  signal.addEventListener('abort', cancel, { once: true });
  modal.open();
  if (video) {
    waiting(t('正在载入视频…', 'Loading video…'));
    seek.type = 'range';
    seek.min = seek.value = '0';
    seek.step = '0.001';
    seek.setAttribute('aria-label', t('视频时间', 'Video time'));
    timeline.append(seek, time);
    video.muted = video.playsInline = true;
    video.preload = 'auto';
    seek.disabled = true;
    video.onloadeddata = () => {
      seek.max = video.duration;
      seek.disabled = false;
      time.textContent = '0.000 s';
      load();
    };
    video.onerror = () => waiting(t('浏览器无法解码此视频', 'Cannot decode this video'));
    seek.oninput = () => {
      revision++;
      waiting(t('正在定位…', 'Seeking…'));
      time.textContent = seek.valueAsNumber.toFixed(3) + ' s';
      video.currentTime = seek.valueAsNumber;
    };
    video.onseeked = load;
    video.src = url = URL.createObjectURL(file);
  } else load();
  return result;
}
