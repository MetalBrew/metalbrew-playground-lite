import Camera from '@icon-park/svg/es/icons/Camera';
import Close from '@icon-park/svg/es/icons/Close';
import Undo from '@icon-park/svg/es/icons/Undo';
import Check from '@icon-park/svg/es/icons/Check';
import AddPicture from '@icon-park/svg/es/icons/AddPicture';
import { mediaEvent } from '../scenes/shared/media-event.js';
import { button, element } from '../ui/controls.js';
import { showPanel } from '../ui/floating-panel.js';
import { setPressed } from '../ui/choice-state.js';
import { cameraInfo, lensName } from '../ui/camera-info.js';
import { drawCamera } from '../sim2real/browser-camera.js';
import { glyph } from '../ui/lite-icons.js';
import { locale, msg } from '../locales/index.js';
import './references.css';

const t = (zh, en) => (locale === 'zh' ? zh : en);
const color = (index) => 'hsl(' + ((index * 137.508 + 43) % 360) + ' 96% 66%)';
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));

function paint(canvas, shot, marks, active) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(shot, 0, 0);
  const scale = width / (canvas.clientWidth || Math.min(width, 860));
  const radius = 11 * scale;
  ctx.font = 'bold ' + 12 * scale + 'px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const mark of marks) {
    const { point, box, number, color } = mark;
    const [x, y] = box ?? point;
    ctx.beginPath();
    if (box) ctx.rect(...box);
    else ctx.arc(x, y, scale * 4, 0, Math.PI * 2);
    if (mark === active || point) {
      ctx.fillStyle = color;
      ctx.globalAlpha = point ? 1 : 0.18;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = (mark === active ? 5 : 3.5) * scale;
    ctx.strokeStyle = '#10141db0';
    ctx.stroke();
    ctx.lineWidth -= 1.6 * scale;
    ctx.strokeStyle = color;
    ctx.stroke();
    if (!number) continue;
    const cx = clamp(x + (box ? 0 : radius * 1.5), radius, width - radius);
    const cy = clamp(y - (box ? 0 : radius * 1.5), radius, height - radius);
    mark.badge = [cx, cy];
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = scale;
    ctx.strokeStyle = ctx.fillStyle = '#10141d';
    ctx.stroke();
    ctx.fillText(String(number), cx, cy);
  }
}

function sourcesFor(live, binding, history) {
  const { cameraNodes, stage } = live;
  const { backend, robots, switching } = live.status();
  const sources = [];
  if (switching || (binding && binding.backend !== backend)) return sources;
  for (const { robot, id, lens, key } of cameraNodes?.previews(backend) ?? []) {
    if (binding && robot !== binding.id) continue;
    const camera = key === 'head' ? lens : key;
    sources.push({
      identity: { label: lensName(lens), device: robot, robot: robots.find((r) => r.id === robot), backend },
      info: { kind: 'onboard', camera, robot, id, backend, scene: live.project.id },
      read: () => cameraNodes.snapshot(id, robot),
    });
  }
  const external = binding ? cameraNodes?.visible(binding.id) : cameraNodes?.list(backend);
  for (const { id, note, label, fov } of external ?? []) {
    sources.push({
      identity: { label: note || label || id, device: note || label ? id : '', fov, backend },
      info: { kind: 'external', camera: id, id, backend, scene: live.project.id },
      read: () => cameraNodes.snapshot(id, binding?.id),
    });
  }
  if (binding) return sources;
  if (stage && backend === 'sim')
    sources.push({
      identity: { label: t('当前场景', 'Scene'), backend },
      info: { kind: 'scene' },
      read() {
        stage.renderFrame();
        return createImageBitmap(stage.renderer.domElement);
      },
    });
  for (const [i, image] of history.entries())
    sources.push({
      identity: { label: t('对话图片 ', 'Chat image ') + (i + 1), badge: '' },
      info: { kind: 'history' },
      read: () => createImageBitmap(image),
    });
  return sources;
}

function encode(shot, marks = []) {
  const canvas = element('canvas', '');
  if (shot.video) drawCamera(shot, canvas.getContext('2d'));
  else {
    canvas.width = shot.width;
    canvas.height = shot.height;
    paint(canvas, shot, marks);
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error(msg.notebook.encodingFailed))),
      'image/jpeg',
      0.94,
    ),
  );
}

export async function videoPoster(file, signal) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  video.muted = video.playsInline = true;
  try {
    const loading = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
    await mediaEvent(video, 'loadeddata', loading, () => {
      video.src = url;
    });
    if (Number.isFinite(video.duration) && video.duration > 0.1) {
      await mediaEvent(video, 'seeked', loading, () => {
        video.currentTime = Math.min(0.5, video.duration / 2);
      });
    }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 160 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    // A native model can still accept a codec the browser cannot preview.
    signal.throwIfAborted();
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function previewFrame({ shot, id }, live, binding) {
  if (!(shot.video?.videoWidth ?? shot.width)) throw Error(t('等待相机画面', 'Waiting for camera'));
  const reference = { kind: 'photo', capturedAt: new Date().toISOString() };
  if (!binding) {
    const { backend } = live.status();
    const lens = live.cameraNodes.previews(backend).find((c) => c.id === id);
    Object.assign(
      reference,
      { scene: live.project.id, backend, id },
      lens ? { kind: 'onboard', robot: lens.robot, camera: lens.lens } : { kind: 'external', camera: id },
    );
  }
  const image = await encode(shot);
  return { file: new File([image], 'snapshot.jpg', { type: image.type }), reference };
}

export function captureReferences({
  trigger,
  live,
  binding,
  file,
  isVideo,
  history,
  signal,
  previous,
  offset,
}) {
  const dialog = element('section', 'capture-panel');
  const title = file
    ? previous?.camera || previous?.name || file.name || msg.notebook.preview
    : t('相机', 'Cameras');
  dialog.setAttribute('aria-label', title);
  const header = element('header', '');
  header.innerHTML = glyph(Camera, 20);
  header.append(
    element('strong', '', title),
    element('small', '', t('点选或拖框标注', 'Tap or drag to mark')),
    button(msg.createMode.cancel, Close, cancel),
  );
  const body = element('div', 'capture-body');
  const list = element('nav', 'capture-sources');
  const area = element('div', 'capture-area');
  const canvas = element('canvas', '');
  const note = element('input', 'capture-note');
  note.placeholder = t('添加备注…', 'Add a note…');
  note.setAttribute('aria-label', note.placeholder);
  canvas.hidden = true;
  note.inert = true;
  const status = element('span', '');
  status.role = 'status';
  area.append(canvas, note, status);
  const toolbar = element('div', 'capture-actions');
  const undoLabel = t('撤销', 'Undo');
  const undo = button(undoLabel, Undo, remove, undoLabel);
  const count = element('output', '');
  count.title = t('已标注', 'Selections');
  count.setAttribute('aria-label', count.title);
  const doneLabel = t('附加', 'Attach');
  const done = button(doneLabel, Check, () => save(false), doneLabel);
  done.classList.add('primary');
  const summary = element('span', '');
  summary.append(t('已选', 'Selected'), count);
  const video = isVideo && element('video', '');
  const frames = [];
  const marks = [];
  const sources = file
    ? [
        {
          info: previous ?? { kind: video ? 'video' : 'photo', name: file.name },
          read: () => createImageBitmap(file),
        },
      ]
    : sourcesFor(live, binding, history);
  toolbar.append(summary, undo, done);
  if (!file) body.append(list);
  body.append(area, toolbar);
  dialog.append(header, body);
  const hide = showPanel(trigger, dialog, cancel);
  const { promise, resolve } = Promise.withResolvers();
  let current,
    active,
    start,
    closed,
    url,
    version = 0;
  function close(result) {
    if (closed) return;
    closed = true;
    version++;
    signal.removeEventListener('abort', cancel);
    live.cameraNodes?.events.removeEventListener('change', cancel);
    observer.disconnect();
    for (const source of sources) source.shot?.close();
    if (video) {
      video.onloadeddata = video.onseeked = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
    hide();
    resolve(result);
  }
  function cancel() {
    close([]);
  }
  function select(mark) {
    active = mark;
    note.inert = !mark;
    if (mark) note.value = mark.note ?? '';
    else note.blur();
    draw();
  }
  function draw() {
    undo.disabled = !marks.length;
    done.disabled = !current?.shot && !marks.length;
    const total = String(marks.length + frames.length);
    if (count.textContent !== total) count.textContent = total;
    for (const source of sources) {
      if (!source.row) continue;
      setPressed(source.row, current === source);
      const n = marks.filter((m) => m.source === source).length;
      if (source.badge.textContent !== String(n || '')) source.badge.textContent = n || '';
    }
    if (!current?.shot || canvas.hidden) return;
    marks.forEach((mark, i) => {
      mark.number = offset + frames.length + i + 1;
      mark.color = color(mark.number - 1);
    });
    paint(
      canvas,
      current.shot,
      marks.filter((m) => m.source === current),
      active,
    );
    if (!active) return;
    const [x, y, w = 0, h = 0] = active.box ?? active.point;
    const scale = canvas.clientWidth / canvas.width;
    const cx = canvas.offsetLeft + (x + w / 2) * scale;
    const gap = active.box ? 5 : 10;
    const bottom = canvas.offsetTop + (y + h) * scale + gap;
    note.style.left = clamp(cx - note.offsetWidth / 2, 6, area.clientWidth - note.offsetWidth - 6) + 'px';
    note.style.top =
      (bottom + note.offsetHeight < area.clientHeight - 6
        ? bottom
        : Math.max(6, canvas.offsetTop + y * scale - note.offsetHeight - gap)) + 'px';
    note.style.setProperty('--mark', active.color);
  }
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  note.oninput = () => {
    if (active) active.note = note.value;
  };
  dialog.addEventListener('pointerdown', (event) => {
    if (active && event.target !== note && event.target !== canvas) select(null);
  });
  note.addEventListener('blur', () => {
    if (active && !start) select(null);
  });
  note.onkeydown = (event) => {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    select(null);
  };
  function remove() {
    const mark = marks.pop();
    if (!mark) return;
    select(null);
    if (current !== mark.source) void load(mark.source);
  }
  function waiting(text) {
    status.textContent = text;
    canvas.hidden = true;
    start = null;
    select(null);
  }
  async function load(source) {
    const revision = ++version;
    current = source;
    waiting(t('正在截取…', 'Capturing…'));
    if (!source) return waiting(t('没有可用相机', 'No cameras available'));
    try {
      if (!source.shot) {
        const shot = await (video ? createImageBitmap(video) : source.read());
        if (revision !== version) return shot.close();
        source.shot = shot;
        source.info = { capturedAt: new Date().toISOString(), ...source.info };
        if (video) source.info.seconds = video.currentTime;
      }
      canvas.width = source.shot.width;
      canvas.height = source.shot.height;
      canvas.style.setProperty('--ratio', canvas.width / canvas.height);
      status.textContent = '';
      canvas.hidden = false;
      select(file ? marks.at(-1) : null);
    } catch (error) {
      if (revision === version) waiting(error.message);
    }
  }
  function point(e) {
    const r = canvas.getBoundingClientRect();
    return [
      clamp(Math.floor(((e.clientX - r.left) * canvas.width) / r.width), 0, canvas.width - 1),
      clamp(Math.floor(((e.clientY - r.top) * canvas.height) / r.height), 0, canvas.height - 1),
    ];
  }
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = point(e);
    const near = ([u, v]) => (Math.hypot(x - u, y - v) * canvas.clientWidth) / canvas.width < 13;
    const hit = marks.findLast((m) => {
      if (m.source !== current) return false;
      if (m.badge && near(m.badge)) return true;
      if (m.point) return near(m.point);
      const [u, v, w, h] = m.box;
      return x >= u && x <= u + w && y >= v && y <= v + h;
    });
    start = { x, y, hit, dismiss: !!active };
    if (active && active !== hit) select(null);
  };
  canvas.onpointermove = (e) => {
    if (!start || !canvas.hasPointerCapture(e.pointerId)) return;
    const [x, y] = point(e),
      { x: u, y: v } = start;
    if (!start.mark && (Math.hypot(x - u, y - v) * canvas.clientWidth) / canvas.width < 5) return;
    if (!start.mark) {
      if (active) select(null);
      marks.push((start.mark = { source: current }));
    }
    start.mark.box = [Math.min(x, u), Math.min(y, v), Math.abs(x - u) + 1, Math.abs(y - v) + 1];
    draw();
  };
  canvas.onpointerup = (e) => {
    if (!start || !e.isPrimary) return;
    canvas.onpointermove(e);
    let mark = start.mark ?? start.hit;
    if (!mark && !start.dismiss) marks.push((mark = { source: current, point: [start.x, start.y] }));
    start = null;
    select(mark);
  };
  canvas.onpointercancel = () => {
    if (start?.mark) marks.pop();
    start = null;
    select(null);
  };
  async function save(keep) {
    if (dialog.inert) return;
    dialog.inert = true;
    try {
      const chosen = marks.length
        ? marks
        : frames.length && frames.at(-1).reference.seconds === video.currentTime
          ? []
          : [{ source: current }];
      for (const { source, box, point, note, color } of chosen) {
        const selection =
          box || point
            ? [{ ...(box ? { box } : { point }), color, ...(note?.trim() && { note: note.trim() }) }]
            : [];
        const reference =
          binding && source.info.camera
            ? { kind: 'photo', capturedAt: source.info.capturedAt, marks: selection }
            : { ...source.info, marks: selection };
        source.original ??= file && !video ? file : await encode(source.shot);
        const image = selection.length ? await encode(source.shot, selection) : source.original;
        if (closed) return;
        const name =
          image === file && file.name
            ? file.name
            : (reference.camera ?? 'capture') + '-' + (offset + frames.length + 1) + '.jpg';
        frames.push({
          file: new File([image], name, { type: image.type }),
          original: source.original,
          reference,
        });
      }
      if (!keep) return close(frames);
      marks.length = 0;
      select(null);
    } catch (error) {
      live.ui.toast(error.message);
    } finally {
      if (!closed) dialog.inert = false;
    }
  }
  for (const source of file ? [] : sources) {
    const row = (source.row = button(source.identity.label, null, () => load(source)));
    source.badge = element('b', '');
    const info = cameraInfo(source.identity);
    row.title = info.title;
    row.replaceChildren(info, source.badge);
    list.append(row);
  }
  for (const mark of previous?.marks ?? []) marks.push({ ...mark, source: sources[0] });
  signal.addEventListener('abort', cancel, { once: true });
  if (!file) live.cameraNodes?.events.addEventListener('change', cancel);
  if (!video) void load(sources[0]);
  else {
    waiting(t('载入视频…', 'Loading video…'));
    const timeline = element('div', 'capture-time');
    const seek = element('input', '');
    const time = element('output', '');
    const more = button(t('保留此帧', 'Keep frame'), AddPicture, () => save(true));
    seek.type = 'range';
    seek.min = seek.value = '0';
    seek.step = '0.001';
    seek.setAttribute('aria-label', t('视频时间', 'Video time'));
    timeline.append(seek, time, more);
    dialog.append(timeline);
    video.muted = video.playsInline = true;
    video.preload = 'auto';
    seek.disabled = more.disabled = true;
    video.onloadeddata = () => {
      seek.max = video.duration;
      seek.disabled = false;
      time.textContent = '0.000 s';
      video.onseeked();
    };
    video.onerror = () => waiting(t('浏览器无法解码此视频', 'Cannot decode this video'));
    seek.oninput = () => {
      version++;
      marks.length = 0;
      current?.shot?.close();
      current = null;
      more.disabled = true;
      waiting(t('正在定位…', 'Seeking…'));
      time.textContent = seek.valueAsNumber.toFixed(3) + ' s';
      video.currentTime = seek.valueAsNumber;
    };
    video.onseeked = async () => {
      current?.shot?.close();
      sources[0] = { info: { kind: 'video', name: file.name } };
      await load(sources[0]);
      more.disabled = !current?.shot;
    };
    video.src = url = URL.createObjectURL(file);
  }
  return promise;
}
