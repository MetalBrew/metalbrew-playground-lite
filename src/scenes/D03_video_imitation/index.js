import { createMotionStream } from '../../sim2real/motion.js';
import './style.css';
import Plus from '@icon-park/svg/es/icons/Plus';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Delete from '@icon-park/svg/es/icons/Delete';
import Camera from '@icon-park/svg/es/icons/CameraOne';
import Download from '@icon-park/svg/es/icons/Download';
import Volume from '@icon-park/svg/es/icons/VolumeNotice';
import VolumeMute from '@icon-park/svg/es/icons/VolumeMute';
import { Downloads, icon, manifest } from '../../runtime.js';
import { glyph, mountStudioPanels } from '../../studio/panels.js';
import { playbackControls, playbackTime, updatePlaybackButton } from '../../playback-controls.js';
import { toggleField } from '../../toggle-field.js';
import { stepIndicator, updateLoadingStep } from '../../loading-step.js';
import { drawSkeleton, skeletonColors } from '../../skeleton-overlay.js';
import { fingertips, handEdges, sampleHand } from './hand-skeleton.js';
import { decodeTrack } from './track.js';
import { projectSkeleton, skeletonWidth } from './skeleton.js';
import intro from './intro.md?raw';

const scene = 'D03_video_imitation';
const directory = `scenes/${scene}/`;
const asset = (name) => manifest[directory + name].url;
const films = [
  { id: 'rink', title: 'The Rink', year: '1916', credit: '查理·卓别林', duration: 37.996, aspect: 4 / 3, hasAudio: false,
    description: '白天当侍者，得空就去溜冰。卓别林在这部默片里又做回了那个一本正经的闯祸高手，连招待客人也能变成一出喜剧。' },
  { id: 'speech', title: 'The Speech: Function of Gestures', year: '1950', credit: 'Centron Corporation', duration: 22, aspect: 4 / 3, hasAudio: true,
    description: '这是一堂 1950 年的演讲课。讲台上的示范一本正经，背后却是个今天也熟悉的难题：怎样说话，才能让台下的人听得进去？' },
  { id: 's22', title: '动机之谜', credit: 'Dan Pink · TED', duration: 13, aspect: 16 / 9, hasAudio: false,
    description: '奖金越高，事情就做得越好吗？丹·平克在 TED 台上带着一点调侃，聊起这个经理人很容易想当然的问题。' },
  { id: 's12', title: '如何让别人愿意听你说话', credit: 'Julian Treasure · TED', duration: 10, aspect: 16 / 9, hasAudio: false,
    description: '明明在说话，却感觉没人听过吗？声音顾问朱利安·特雷热把 TED 舞台变成了一堂轻松的声音课，聊聊开口时有哪些东西可以由自己掌握。' },
  { id: 's34', title: '下一次疫情', year: '2015', credit: '比尔·盖茨 · TED', duration: 10, aspect: 16 / 9, hasAudio: false,
    description: '2015 年，西非刚经历埃博拉疫情。比尔·盖茨语气平静地追问：如果下一次疫情来得更快、传得更远，我们现在该准备什么？' },
  { id: 'm30', title: '欢乐音乐妙无穷', year: '1962', credit: 'The Music Man', duration: 12, aspect: 16 / 9, hasAudio: false,
    description: '镇上添了张台球桌，哈罗德·希尔却唱得仿佛天要塌了。他巴不得家长们越听越慌，这样就好推销自己的少年乐队计划。' },
  { id: 'm31', title: '暴风雨', year: '1943', credit: 'Stormy Weather · Cab Calloway', duration: 10, aspect: 16 / 9, hasAudio: false,
    description: '在《暴风雨》的《Jumpin’ Jive》一场里，卡布·卡洛威和他的乐队先把场子炒热。尼古拉斯兄弟那段后来成为经典的踢踏舞，就在同一场演出里。' },
].map((film) => ({ ...film, url: asset(film.id + '.webm'), poster: asset(film.id + '.webp') }));
const steps = [
  { stage: 'video', label: '准备视频', weight: 5 },
  { stage: 'models', label: '载入模型', weight: 15 },
  { stage: 'image', label: '人物检测', weight: 0, compute: true },
  { stage: 'image', label: '身体与手部识别', weight: 55, compute: true },
  { stage: 'lift', label: '3D 姿态估计', weight: 20, compute: true },
  { stage: 'robot', label: '生成机器人动作', weight: 5 },
];
const playbackSteps = ['读取动作轨迹', '缓冲视频'];
const chains = [[0, 1, 2, 3], [1, 4, 5, 6], [1, 7, 8, 9]];
const volumeToggleMarkup = '<button type="button" class="video-imitation-volume-toggle" aria-label="音量" title="音量" aria-expanded="false" aria-controls="video-imitation-volume" hidden></button>';
const volumeControls = `<div class="video-imitation-volume" id="video-imitation-volume" role="group" aria-label="视频音量控件" inert>
  <button type="button" class="video-imitation-mute"></button>
  <input type="range" min="0" max="100" step="1" aria-label="视频音量">
</div>`;

const entryMarkup = `<div class="video-imitation-entry" data-state="add">
  <button type="button" class="video-imitation-add" aria-label="添加视频" aria-expanded="false" aria-controls="video-imitation-choices">${glyph(Plus, 48)}</button>
  <div class="video-imitation-choices" id="video-imitation-choices" inert>
    <button type="button">${glyph(Camera, 43)}<span>录制视频</span></button>
    <button type="button">${glyph(Download, 43)}<span>导入视频</span></button>
  </div>
  <input type="file" accept="video/*,.mp4,.mov,.m4v,.webm,.ogv,.mkv" hidden>
  <section class="video-imitation-upload" inert>
    <svg class="video-imitation-upload-ring" aria-hidden="true"><rect></rect><rect pathLength="100"></rect></svg>
    <header><span class="video-imitation-percent" role="progressbar" aria-label="视频处理进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></span><div class="video-imitation-file-name"><strong></strong><span></span></div></header>
    <div class="loading-steps video-imitation-progress"><ol>${steps.map(({ label, compute }) => `<li>${stepIndicator()}<span>${label}</span>${compute ? '<small></small>' : ''}</li>`).join('')}</ol></div>
    <p class="video-imitation-error" role="status" hidden></p>
    <button type="button" class="video-imitation-cancel">${icon('close', 18)}<span>取消</span></button>
  </section>
</div>`;

function overlay(canvas, { projected: points, projectedHands }, index, fraction) {
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!points) return;
  const start = index * skeletonWidth, end = Math.min(points.length - skeletonWidth, start + skeletonWidth);
  const joints = Array.from({ length: skeletonWidth / 3 }, (_, i) => {
    const a = start + i * 3, b = end + i * 3;
    return [canvas.width * (points[a] + (points[b] - points[a]) * fraction),
      canvas.height * (points[a + 1] + (points[b + 1] - points[a + 1]) * fraction),
      points[a + 2] + (points[b + 2] - points[a + 2]) * fraction];
  });
  const size = Math.max(1.5, Math.min(canvas.width / 125, canvas.height / 92));
  const hands = [0, 1].map((side) => sampleHand(projectedHands, side, index, fraction, canvas.width, canvas.height));
  hands.forEach((hand, side) => {
    if (!hand) return;
    const wrist = joints[chains[side + 1].at(-1)];
    wrist[0] = hand.points[0][0];
    wrist[1] = hand.points[0][1];
  });
  const bones = [], markers = [];
  chains.forEach((chain, side) => {
    const color = skeletonColors[side];
    for (let i = 1; i < chain.length; i++) {
      const a = joints[chain[i - 1]], b = joints[chain[i]];
      bones.push({ a, b, color, uncertain: chain[i - 1] === 0 || Math.min(a[2], b[2]) < .45 });
    }
    for (const joint of side === 0 ? chain : chain.slice(1)) {
      const point = joints[joint];
      const wrist = side && joint === chain.at(-1);
      if (!wrist || !hands[side - 1]) markers.push({ point, color, uncertain: joint === 0 || point[2] < .45, tip: !!wrist });
    }
  });
  drawSkeleton(context, size, bones, markers);
  hands.forEach((hand, side) => {
    if (!hand) return;
    const { points, opacity } = hand, color = skeletonColors[side + 1];
    const bones = handEdges.map(([a, b]) => ({ a: points[a], b: points[b], color, opacity }));
    const markers = points.map((point, joint) => ({ point, color, opacity, tip: fingertips.has(joint) }));
    drawSkeleton(context, Math.max(1, size * .48), bones, markers);
  });
}

function videoCard(film, play, remove) {
  const card = document.createElement('article'); card.className = 'video-imitation-clip';
  const button = document.createElement('button');
  button.className = 'video-imitation-thumbnail'; button.type = 'button';
  button.setAttribute('aria-label', `播放 ${film.title}`);
  button.innerHTML = `<span class="video-imitation-play">${glyph(Play, 26)}</span><small></small><time>${playbackTime(Math.round(film.duration))}</time>`;
  button.querySelector('small').textContent = film.title;
  if (film.poster) {
    const image = new Image();
    if (film.mirrored) image.className = 'is-mirrored';
    image.alt = ''; image.src = film.poster; button.prepend(image);
  }
  button.onclick = () => play(film, button);
  card.append(button);
  if (remove) {
    const discard = document.createElement('button');
    discard.type = 'button'; discard.className = 'studio-icon studio-danger video-imitation-discard';
    discard.title = '删除视频'; discard.setAttribute('aria-label', `删除 ${film.title}`);
    discard.innerHTML = glyph(Delete, 17); discard.onclick = remove; card.append(discard);
  }
  return card;
}

export function createVideoImitation({ stage, visual, model, onError }) {
  const downloads = new Downloads(() => {});
  const builtin = new Map(), imported = new Set();
  let elements, player, about, media, canvas, controls, skeleton, closeButton, loading, file, add, entry, choices, uploadPanel, uploadSteps, uploadPercent, camera;
  let volumeToggle, volumePopover;
  let selection, upload, disposed = false, previousTime = -1, frameRequest, scroll = 0, width, minWidth;
  let robot, robotTask, motionTimer, lastPositions;
  let lastVolume = 1;
  const events = new AbortController();
  function loadRobot() {
    robotTask ??= import('./motion.js').then(({ prepareRobotMotion }) => {
      events.signal.throwIfAborted();
      return prepareRobotMotion(downloads, model);
    }).then((loaded) => {
      if (disposed) {
        loaded.dispose();
        events.signal.throwIfAborted();
      }
      robot = loaded;
      return loaded;
    }).catch((error) => {
      robotTask = null;
      throw error;
    });
    return robotTask;
  }
  const motionStream = createMotionStream((connected) => {
    if (disposed) return;
    visual.setEnvironmentGhosted(connected);
    clearInterval(motionTimer);
    if (!connected) return;
    if (!robot) void loadRobot().catch((error) => {
      if (!disposed && motionStream.connected) onError(error.message);
    });
    motionTimer = setInterval(sendMotion, 10);
    resetPose();
    if (selection) {
      selection.autoplay = false;
      media.pause(); stopFrame();
      media.currentTime = 0;
      previousTime = -1;
      if (selection.ready) refresh(0);
    }
  });
  function resetPose() {
    lastPositions = undefined;
    visual.reset(); stage.update();
  }
  function samplePose(time) {
    const { frames, rate, angles } = selection.track;
    const frame = Math.min(time * rate, frames - 1), index = Math.floor(frame);
    robot.sample(angles, index, frame - index);
    return frame;
  }
  function sendMotion() {
    if (!robot) return;
    const ready = selection?.ready && media.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    if (ready) {
      samplePose(media.currentTime);
      lastPositions = robot.positions();
    }
    motionStream.send(robot.jointNames, lastPositions ?? robot.initialPositions, !!ready && !media.paused && !media.ended);
  }
  function entryState(state) {
    entry.dataset.state = state;
    add.inert = state !== 'add';
    add.setAttribute('aria-expanded', String(state === 'choices'));
    choices.inert = state !== 'choices';
    uploadPanel.inert = state !== 'upload';
  }
  const draw = (time = media.currentTime) => {
    if (!selection?.ready || media.readyState < 2) return;
    if (time === previousTime) return;
    previousTime = time;
    const frame = samplePose(time), i = Math.floor(frame);
    visual.update({ poses: robot.snapshot() });
    stage.update();
    if (motionStream.connected) lastPositions = robot.positions();
    if (skeleton.checked) overlay(canvas, selection.track, i, frame - i);
    controls.querySelector('.demo-seek').value = String(time);
    controls.querySelector('.demo-time').textContent = playbackTime(media.ended ? Math.round(time) : time);
  };
  const videoFrame = (_, metadata) => {
    frameRequest = undefined;
    draw(metadata?.mediaTime);
    if (selection && !media.paused && !media.ended) {
      frameRequest = media.requestVideoFrameCallback ? media.requestVideoFrameCallback(videoFrame) : requestAnimationFrame(videoFrame);
    }
  };
  const stopFrame = () => {
    if (frameRequest === undefined) return;
    if (media.cancelVideoFrameCallback) media.cancelVideoFrameCallback(frameRequest); else cancelAnimationFrame(frameRequest);
    frameRequest = undefined;
  };
  function refresh(time) {
    if (!selection?.ready) return;
    player.classList.toggle('is-playing', !media.paused && !media.ended);
    updatePlaybackButton(controls.querySelector('.demo-toggle'), '视频', !media.paused, media.ended);
    draw(time);
  }
  function refreshVolume() {
    if (!selection) return;
    const [button, range] = volumePopover.children;
    const silent = media.muted || media.volume === 0;
    const label = silent ? '取消静音' : '静音';
    if (media.volume > 0) lastVolume = media.volume;
    if (button.getAttribute('aria-label') !== label) {
      const symbol = silent ? VolumeMute : Volume;
      button.innerHTML = glyph(symbol, 22);
      volumeToggle.innerHTML = glyph(symbol, 22);
      button.setAttribute('aria-label', label);
      button.title = label;
    }
    range.value = silent ? '0' : String(Math.round(media.volume * 100));
    const { film } = selection;
    if (film.hasAudio == null && media.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      (media.audioTracks?.length || media.webkitAudioDecodedByteCount > 0)) film.hasAudio = true;
    volumeToggle.hidden = !film.hasAudio;
  }
  function showVolume(open) {
    volumePopover.inert = !open;
    volumeToggle.setAttribute('aria-expanded', String(open));
  }
  function loadStatus(error = '') {
    if (!selection) return;
    const done = [!!selection.track && !!robot, media.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA];
    const status = loading.querySelector('strong');
    const message = error || '正在准备播放';
    if (status.textContent !== message) status.textContent = message;
    loading.querySelector('ol').hidden = !!error;
    const pending = done.indexOf(false);
    loading.querySelectorAll('li').forEach((item, i) => updateLoadingStep(item, { done: done[i], current: i === pending }));
    if (error) {
      selection.failed = true;
      selection.ready = false;
      showVolume(false);
      player.classList.remove('is-playing');
      loading.hidden = false;
      controls.hidden = true;
      skeleton.disabled = true;
      return;
    }
    if (selection.failed || selection.ready || !done.every(Boolean)) return;
    selection.ready = true;
    loading.hidden = true;
    controls.hidden = false;
    skeleton.disabled = false;
    refresh();
    const current = selection;
    if (!current.autoplay) return;
    void media.play().catch((failure) => {
      if (selection === current && failure.name !== 'NotAllowedError' && failure.name !== 'AbortError') {
        loadStatus('视频暂时无法播放。');
      }
    });
  }

  function end(restore = true) {
    if (!selection) return;
    const focus = selection.button;
    showVolume(false);
    selection = null; stopFrame();
    media.pause(); media.removeAttribute('src'); media.removeAttribute('poster'); media.load();
    player.hidden = about.hidden = true;
    const { interaction, detail, rightPanels } = elements;
    interaction.hidden = detail.hidden = false;
    rightPanels.classList.remove('video-imitation-playing');
    rightPanels.style.width = width; rightPanels.style.minWidth = minWidth;
    if (restore) {
      rightPanels.scrollTop = scroll; focus.focus({ preventScroll: true });
      resetPose();
    }
  }

  async function open(film, button) {
    if (selection) return;
    const { interaction, detail, rightPanels } = elements;
    const current = selection = { film, button, track: film.track || builtin.get(film.id), autoplay: true };
    previousTime = -1; scroll = rightPanels.scrollTop;
    ({ width, minWidth } = rightPanels.style);
    rightPanels.style.removeProperty('width'); rightPanels.style.removeProperty('min-width');
    rightPanels.style.setProperty('--video-aspect', film.aspect);
    media.parentElement.classList.toggle('is-mirrored', !!film.mirrored);
    player.classList.remove('is-playing');
    loading.hidden = false;
    controls.hidden = true;
    skeleton.disabled = true;
    controls.innerHTML = playbackControls(film.duration, '视频') + volumeControls;
    controls.querySelector('.demo-controls').insertAdjacentHTML('beforeend', volumeToggleMarkup);
    volumeToggle = controls.querySelector('.video-imitation-volume-toggle');
    volumePopover = controls.querySelector('.video-imitation-volume');
    if (film.poster) media.poster = film.poster;
    media.src = film.url;
    refreshVolume();
    loadStatus();
    about.querySelector('h2').textContent = film.title;
    about.querySelector('small').textContent = [film.year, film.credit].filter(Boolean).join(' · ');
    about.querySelector('p').textContent = film.description || '';
    about.querySelector('p').hidden = !film.description;
    interaction.hidden = detail.hidden = true;
    player.hidden = about.hidden = false;
    rightPanels.classList.add('video-imitation-playing'); rightPanels.scrollTop = 0;
    closeButton.focus({ preventScroll: true });
    try {
      const key = directory + film.id + '.bin';
      const bytes = current.track ? null : downloads.load([key]).finally(() => downloads.release([key]));
      const [loaded, data] = await Promise.all([loadRobot(), bytes]);
      if (data) {
        current.track = decodeTrack(data[0], loaded.count);
        builtin.set(film.id, current.track);
      }
      if (selection === current && !current.failed) loadStatus();
    } catch (error) { if (selection === current && !current.failed) loadStatus(error.message); }
  }

  async function addVideo(source, mirrored = false) {
    if (!source || upload) return;
    const own = upload = new AbortController(), url = URL.createObjectURL(source);
    const fileName = uploadPanel.querySelector('.video-imitation-file-name');
    const name = fileName.querySelector('strong'), extension = fileName.querySelector('span');
    const suffix = source.name.match(/\.[^.]{1,8}$/)?.[0] || '';
    name.textContent = source.name.slice(0, source.name.length - suffix.length);
    extension.textContent = suffix;
    fileName.title = source.name;
    name.scrollLeft = 0;
    const failure = uploadPanel.querySelector('.video-imitation-error');
    failure.textContent = ''; failure.hidden = true;
    const list = uploadPanel.querySelector('ol'), cancel = uploadPanel.querySelector('button');
    uploadPanel.classList.remove('has-error');
    cancel.lastElementChild.textContent = '取消';
    entryState('upload');
    if (!selection) cancel.focus({ preventScroll: true });
    let lastPercent = -1, lastStage, lastBackend;
    function progress(active, fraction, backend) {
      if (disposed || upload !== own) return;
      const index = steps.findLastIndex((step) => step.stage === active);
      const value = steps.slice(0, index).reduce((total, step) => total + step.weight, 0) + steps[index].weight * fraction;
      if (lastPercent !== value) {
        uploadPanel.style.setProperty('--upload-progress', value);
        const percent = Math.round(value);
        if (Math.round(lastPercent) !== percent) uploadPercent.setAttribute('aria-valuenow', String(percent));
        lastPercent = value;
      }
      if (lastStage === active && lastBackend === backend) return;
      lastStage = active; lastBackend = backend;
      uploadSteps.forEach((step, i) => {
        const current = steps[i].stage === active;
        updateLoadingStep(step, { done: i < index && !current, current });
        if (steps[i].compute) step.querySelector('small').textContent = backend || '';
      });
      list.style.setProperty('--steps-offset', Math.max(0, index - 2));
    }
    progress('video', 0);
    let saved = false;
    try {
      const { estimateVideo, hasAudioTrack } = await import('./estimate.js');
      const audio = hasAudioTrack(source, own.signal).catch(() => undefined);
      const [estimated] = await Promise.all([estimateVideo(url, own.signal, progress, source, mirrored), loadRobot()]);
      const { xy, xyz, handFrames, handPoints, handTracking, thumbnail, aspect, ...track } = estimated;
      const angles = new Float32Array(track.frames * robot.count);
      const batch = 8;
      for (let i = 0; i < track.frames; i += batch) {
        own.signal.throwIfAborted();
        const end = Math.min(i + batch, track.frames);
        robot.retarget(xyz, angles, i, end, handFrames);
        progress('robot', end / track.frames, track.backend);
        await new Promise(requestAnimationFrame);
      }
      const hasAudio = await audio;
      own.signal.throwIfAborted();
      if (!angles.every(Number.isFinite)) throw new Error('无法为该视频生成有效的机器人动作。');
      track.angles = angles;
      Object.assign(track, projectSkeleton(xy, xyz, aspect, handPoints));
      const film = { url, title: source.name, duration: track.duration, aspect, track, mirrored, hasAudio, poster: thumbnail && URL.createObjectURL(thumbnail) };
      imported.add(film); saved = true;
      const card = videoCard(film, open, async () => {
        const next = card.nextElementSibling?.querySelector('.video-imitation-thumbnail') || card.previousElementSibling?.querySelector('.video-imitation-thumbnail');
        card.inert = true;
        next?.focus({ preventScroll: true });
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const height = card.getBoundingClientRect().height;
          await card.animate([{ height: `${height}px`, opacity: 1 }, { height: '0px', opacity: 0, marginBottom: '-12px', scale: .96 }], { duration: 220, easing: 'ease-in-out', fill: 'forwards' }).finished.catch(() => {});
        }
        imported.delete(film); URL.revokeObjectURL(film.url);
        if (film.poster) URL.revokeObjectURL(film.poster);
        card.remove();
      });
      entry.before(card);
      entryState('add');
      if (handTracking !== 'detected') onError(handTracking === 'unavailable' ? '手部识别不可用，已保留上半身动作。' : '未识别到清晰的手部动作，已保留上半身动作。');
      if (!selection) card.querySelector('.video-imitation-thumbnail').focus();
    } catch (error) {
      const cancelled = own.signal.aborted;
      own.abort();
      if (disposed) return;
      if (cancelled) { entryState('add'); if (!selection) add.focus({ preventScroll: true }); }
      else {
        failure.textContent = error.message; failure.hidden = false;
        uploadPanel.classList.add('has-error');
        cancel.lastElementChild.textContent = '返回';
      }
    } finally {
      if (!saved) URL.revokeObjectURL(url);
      if (upload === own) upload = null;
    }
  }

  return {
    mount(panels) {
      elements = panels;
      const { interaction, detail } = elements;
      mountStudioPanels(panels, scene, intro);
      detail.classList.remove('studio-window');
      detail.innerHTML = `<h2>视频列表</h2><div class="video-imitation-list">${entryMarkup}</div>`;
      entry = detail.querySelector('.video-imitation-entry'); choices = entry.querySelector('.video-imitation-choices');
      add = detail.querySelector('.video-imitation-add'); file = detail.querySelector('input');
      uploadPanel = detail.querySelector('.video-imitation-upload'); uploadSteps = [...uploadPanel.querySelectorAll('li')];
      uploadPercent = uploadPanel.querySelector('.video-imitation-percent');
      const name = uploadPanel.querySelector('strong');
      const updateName = () => {
        const remaining = name.scrollWidth - name.clientWidth;
        name.tabIndex = remaining > 1 ? 0 : -1;
        name.classList.toggle('fade-start', name.scrollLeft > 1);
        name.classList.toggle('fade-end', remaining - name.scrollLeft > 1);
      };
      const nameObserver = new ResizeObserver(updateName), textObserver = new MutationObserver(updateName);
      nameObserver.observe(name);
      textObserver.observe(name, { childList: true });
      events.signal.addEventListener('abort', () => { nameObserver.disconnect(); textObserver.disconnect(); }, { once: true });
      name.onscroll = updateName;
      name.onwheel = (event) => {
        if (event.deltaX || name.scrollWidth <= name.clientWidth) return;
        const before = name.scrollLeft;
        name.scrollLeft += Math.sign(event.deltaY) * Math.min(70, Math.abs(event.deltaY));
        if (name.scrollLeft !== before) event.preventDefault();
      };
      for (const film of films) entry.before(videoCard(film, open));
      const [record, importVideo] = choices.querySelectorAll('button');
      add.onclick = () => { entryState('choices'); record.focus({ preventScroll: true }); };
      importVideo.onclick = () => { entryState('add'); add.focus({ preventScroll: true }); file.click(); };
      record.onclick = async () => {
        if (camera) { camera.open(); entryState('add'); return; }
        try {
          const { createVideoCamera } = await import('./camera.js');
          if (disposed || entry.dataset.state !== 'choices' || camera) return;
          camera = createVideoCamera((recording) => addVideo(recording, true), () => add.focus({ preventScroll: true }));
          camera.open(); entryState('add');
        } catch { onError('拍摄窗口暂时无法打开。'); }
      };
      file.onchange = () => { const source = file.files[0]; file.value = ''; void addVideo(source); };
      uploadPanel.querySelector('button').onclick = () => {
        if (upload) upload.abort();
        else { entryState('add'); add.focus({ preventScroll: true }); }
      };
      document.addEventListener('pointerdown', (event) => {
        if (entry.dataset.state === 'choices' && !entry.contains(event.target)) entryState('add');
        if (volumePopover && !volumePopover.inert && !volumePopover.contains(event.target) && !volumeToggle.contains(event.target)) showVolume(false);
      }, { signal: events.signal });

      player = document.createElement('section'); player.className = 'glass panel video-imitation-player'; player.hidden = true;
      player.setAttribute('aria-label', '视频播放器');
      player.innerHTML = `<div class="video-imitation-surface"><div class="video-imitation-media"><video playsinline preload="auto" aria-label="原始视频"></video><canvas aria-hidden="true"></canvas></div><div class="video-imitation-actions"><button type="button" class="demo-collapse visible" aria-label="关闭视频" title="关闭视频">${icon('close', 22)}</button>${toggleField('show-skeleton', '显示骨架', { checked: true })}</div><div class="video-imitation-loading" role="status" hidden><strong></strong><ol>${playbackSteps.map((step) => `<li>${stepIndicator()}${step}</li>`).join('')}</ol></div><div class="video-imitation-controls video-imitation-playback" hidden></div></div>`;
      about = document.createElement('section'); about.className = 'glass panel video-imitation-about'; about.hidden = true;
      about.innerHTML = '<header><h2></h2><small></small></header><p></p>';
      detail.after(player, about);
      motionStream.mount(about);
      media = player.querySelector('video'); canvas = player.querySelector('canvas'); controls = player.querySelector('.video-imitation-controls');
      loading = player.querySelector('.video-imitation-loading');
      skeleton = player.querySelector('[name=show-skeleton]'); closeButton = player.querySelector('.video-imitation-actions button');
      closeButton.onclick = () => end();
      skeleton.onchange = () => {
        canvas.hidden = !skeleton.checked; previousTime = -1; draw();
      };
      function sizeVideo() {
        if (!selection || !media.videoWidth || !media.videoHeight) return;
        elements.rightPanels.style.setProperty('--video-aspect', media.videoWidth / media.videoHeight);
        canvas.width = media.videoWidth; canvas.height = media.videoHeight;
        previousTime = -1; draw();
      }
      media.onresize = sizeVideo;
      media.onloadedmetadata = () => {
        sizeVideo();
        controls.querySelector('.demo-seek').max = String(media.duration);
        controls.querySelector('small').textContent = playbackTime(Math.round(media.duration));
      };
      media.onloadeddata = refreshVolume;
      media.onplaying = refreshVolume;
      media.onvolumechange = refreshVolume;
      media.ontimeupdate = () => {
        if (selection && selection.film.hasAudio == null && media.webkitAudioDecodedByteCount > 0) refreshVolume();
      };
      media.oncanplay = () => { if (!selection?.failed) loadStatus(); };
      media.onseeked = () => refresh();
      media.onplay = () => { previousTime = -1; refresh(); stopFrame(); videoFrame(); };
      media.onpause = () => { stopFrame(); previousTime = -1; refresh(); };
      media.onended = () => { previousTime = -1; refresh(); };
      media.onerror = () => loadStatus('视频无法播放。');
      controls.onclick = (event) => {
        if (!selection?.ready) return;
        if (event.target.closest('.video-imitation-volume-toggle')) { showVolume(volumePopover.inert); return; }
        if (event.target.closest('.video-imitation-mute')) {
          if (media.volume === 0) { media.volume = lastVolume; media.muted = false; }
          else media.muted = !media.muted;
          return;
        }
        if (!event.target.closest('.demo-toggle')) return;
        if (media.paused) {
          if (media.ended) media.currentTime = 0;
          void media.play().catch(() => onError('视频暂时无法播放。'));
        } else media.pause();
      };
      controls.oninput = ({ target }) => {
        if (!selection?.ready) return;
        if (target.matches('.demo-seek')) media.currentTime = Number(target.value);
        else if (target.matches('.video-imitation-volume input')) {
          media.volume = Number(target.value) / 100;
          media.muted = false;
        }
      };
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (volumePopover && !volumePopover.inert) {
          event.preventDefault(); showVolume(false); volumeToggle.focus({ preventScroll: true }); return;
        }
        if (selection) { event.preventDefault(); end(); }
        if (entry.dataset.state === 'choices') { event.preventDefault(); entryState('add'); add.focus({ preventScroll: true }); }
      }, { signal: events.signal });
      interaction.hidden = false;
    },
    dispose() {
      disposed = true; clearInterval(motionTimer); motionStream.dispose(); visual.setEnvironmentGhosted(false); upload?.abort(); downloads.cancel(); events.abort(); camera?.dispose(); end(false);
      player?.remove(); about?.remove(); robot?.dispose();
      for (const film of imported) {
        URL.revokeObjectURL(film.url);
        if (film.poster) URL.revokeObjectURL(film.poster);
      }
    },
  };
}
