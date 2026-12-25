import Close from '@icon-park/svg/es/icons/Close';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import { button, element } from '../ui/controls.js';
import { bindDialog } from '../ui/dialog.js';
import { lensName } from '../ui/camera-info.js';
import { locale, msg } from '../locales/index.js';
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

export function captureReferences({ live, binding, file, isVideo, history, signal, previous }) {
  const dialog = element('dialog', 'rua-capture cr-dialog');
  const header = element('header', '');
  const source = element('select', '');
  const title = t('截图标注', 'Capture & mark');
  dialog.setAttribute('aria-label', title);
  source.setAttribute('aria-label', t('画面来源', 'Source'));
  const refresh = button(t('重新截图', 'Recapture'), Refresh, () => selected()?.tile ? captureCameras() : load());
  const strip = element('div', 'rua-cameras');
  header.append(source, refresh, button(msg.createMode.cancel, Close, cancel));
  const area = element('div', 'rua-capture-area');
  const canvas = element('canvas', '');
  const error = element('span', '');
  error.role = 'status';
  area.append(canvas, error);
  const help = element('div', 'rua-capture-help', binding
    ? t('点选或拖框，先选物体，再选目标。可直接添加整张图。', 'Tap or drag a box. Select the object first, then its target. Leave unmarked for the whole image.')
    : t('点选或拖框标记参考细节，也可直接添加整张图。', 'Tap or drag a box to highlight details, or add the whole image.'));
  const footer = element('footer', '');
  const undo = button(t('撤销', 'Undo'), null, () => { marks.pop(); draw(); });
  const crop = button(t('仅截框内', 'Crop only'), null, () => save(true));
  const more = button(t('再截一帧', 'Keep frame'), null, () => save(false, true));
  const done = button(t('添加', 'Add'), null, () => {
    if (video && frames.at(-1)?.reference.seconds === video.currentTime && !marks.length) close(frames);
    else save(false);
  });
  done.classList.add('primary');
  const all = button(t('添加全部相机', 'Add all cameras'), null, () => save(false, false, cameras.filter(c => c.shot)));
  footer.append(undo, crop, more, all, done);
  const modal = bindDialog(dialog, cancel);
  const video = isVideo && element('video', '');
  const timeline = element('div', 'rua-frame-time');
  const seek = element('input', '');
  const time = element('output', '');
  const frames = [], sources = [];
  const selected = () => sources[source.selectedIndex];
  let marks = [], original, reference, start, resolve, url, revision = 0, batch = 0;
  function add(label, info, read) {
    source.add(new Option(label, sources.length));
    sources.push({ info, read });
  }
  if (file) {
    add(previous?.name ?? file.name ?? title, previous ?? { kind: video ? 'video' : 'photo', name: file.name }, () => createImageBitmap(file));
    source.disabled = true;
  } else {
    const { cameraNodes, stage } = live;
    const { backend, selected } = live.status();
    const robot = binding?.id ?? selected;
    if (cameraNodes && robot && (!binding || binding.backend === backend)) {
      for (const camera of cameraNodes.previews(backend)) {
        if (camera.robot !== robot) continue;
        const key = camera.key === 'head' ? camera.lens : camera.key;
        add(lensName(key), { kind: 'onboard', camera: key, robot }, () => cameraNodes.snapshot(camera.id, robot));
      }
      for (const { id, note } of cameraNodes.visible(robot)) {
        add(note || id, { kind: 'external', camera: id }, () => cameraNodes.snapshot(id, robot));
      }
    }
    if (stage && backend === 'sim' && binding?.backend !== 'real') add(t('当前场景', 'Scene'), { kind: 'scene' }, () => {
      stage.renderFrame();
      return createImageBitmap(stage.renderer.domElement);
    });
    for (const [i, image] of history.entries()) {
      add(t(`对话图片 ${i + 1}（从新到旧）`, `Chat image ${i + 1} (newest first)`), { kind: 'history' }, () => createImageBitmap(image));
    }
  }
  const cameras = file ? [] : sources.filter(s => s.info.camera);
  cameras.forEach((camera, index) => {
    camera.tile = button(source.options[index].text, null, () => {
      source.selectedIndex = index;
      load();
    });
    camera.preview = element('canvas', '');
    camera.preview.width = 192;
    camera.preview.height = 108;
    camera.tile.prepend(camera.preview);
    strip.append(camera.tile);
  });
  strip.hidden = all.hidden = cameras.length < 2;
  function captureCameras() {
    const version = ++batch;
    refresh.disabled = all.disabled = true;
    for (const camera of cameras) {
      camera.shot?.close();
      camera.shot = camera.error = null;
      camera.marks = [];
      camera.preview.width = 192;
    }
    load();
    Promise.all(cameras.map(async camera => {
      try {
        const shot = await camera.read();
        if (batch !== version) return shot.close();
        camera.shot = shot;
        camera.info.capturedAt = new Date().toISOString();
        const scale = Math.min(192 / shot.width, 108 / shot.height);
        const w = shot.width * scale, h = shot.height * scale;
        camera.preview.getContext('2d').drawImage(shot, (192-w)/2, (108-h)/2, w, h);
      } catch (e) {
        if (batch !== version) return;
        camera.error = e.message;
      }
      if (selected() === camera) load();
    })).then(() => {
      if (batch !== version) return;
      refresh.disabled = false;
      const count = cameras.filter(c => c.shot).length;
      all.disabled = !count;
      all.textContent = t(`添加相机图 (${count})`, `Add camera views (${count})`);
    });
  }
  function close(result) {
    revision++;
    batch++;
    signal.removeEventListener('abort', cancel);
    for (const camera of cameras) camera.shot?.close();
    if (!reference?.camera || file) original?.close();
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
    const current = selected();
    for (const camera of cameras) camera.tile.setAttribute('aria-pressed', camera === current);
    if (current?.tile && !current.shot) return waiting(current.error ?? t('正在截取…', 'Capturing…'));
    try {
      if (!current) throw Error(t('没有可用画面', 'No available source'));
      const shot = current.shot ?? await (video ? createImageBitmap(video) : current.read());
      if (version !== revision) return shot.close();
      if (!reference?.camera || file) original?.close();
      original = shot;
      reference = { capturedAt: new Date().toISOString(), ...current.info };
      if (video) reference.seconds = video.currentTime;
      canvas.width = shot.width;
      canvas.height = shot.height;
      start = null;
      marks = current.marks ?? [...(previous?.marks ?? [])];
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
  async function save(only, keep = false, views = [{ info: reference, shot: original, marks }]) {
    const version = revision;
    dialog.inert = true;
    const saved = [];
    const output = element('canvas', '');
    for (const view of views) {
      const frame = await encodeFrame(output, view, only, frames.length + saved.length + 1);
      if (version !== revision) return;
      if (!frame) {
        dialog.inert = false;
        return waiting(msg.notebook.encodingFailed);
      }
      saved.push(frame);
    }
    frames.push(...saved);
    if (!keep) return close(frames);
    dialog.inert = false;
    marks.length = 0;
    draw();
    help.textContent = t(`已保留 ${frames.length} 帧，拖动时间轴选择下一帧。`, `${frames.length} saved. Scrub to the next frame.`);
  }
  async function encodeFrame(output, { info: reference, shot, marks }, only, index) {
    const info = { ...reference, marks: marks.slice() };
    if (only) {
      const [x, y, w, h] = marks[0].box;
      info.originalSize ??= [shot.width, shot.height];
      info.crop = [x + (info.crop?.[0] ?? 0), y + (info.crop?.[1] ?? 0), w, h];
      delete info.marks;
      output.width = w;
      output.height = h;
      output.getContext('2d').drawImage(shot, x,y,w,h,0,0,w,h);
    } else {
      if (output.width !== shot.width) output.width = shot.width;
      if (output.height !== shot.height) output.height = shot.height;
      paint(output, shot, marks);
    }
    const encode = () => new Promise(resolve => output.toBlob(resolve, 'image/jpeg', .94));
    const blob = encode();
    let clean;
    if (!only && marks.length) {
      if (file && !video) clean = file;
      else {
        paint(output, shot, []);
        clean = await encode();
      }
    }
    const data = await blob;
    if (!data || clean === null) return;
    const name = (info.camera ?? 'capture') + '-' + index + '.jpg';
    return { file: new File([data], name, { type: data.type }), original: clean, reference: info };
  }
  source.onchange = load;
  refresh.hidden = !!file;
  more.hidden = !video;
  dialog.append(header, strip, area, timeline, help, footer);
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
  } else if (cameras.length) captureCameras();
  else load();
  return result;
}
