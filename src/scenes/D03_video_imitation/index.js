import { loadIdle, idlePreview } from '../../simulation/idle.js';
import { motion } from '../../ui/lite-motion.js';
import { msg } from '../../locales/index.js';
import zhIntro from './ui/home_zh.html?raw';
import enIntro from './ui/home_en.html?raw';
import { advancePoseTransition, createPoseTransition } from '../../simulation/pose-transition.js';
import { createMotionStream } from '../../sim2real/motion.js';
import './style.css';
import Folder from '@icon-park/svg/es/icons/FolderOpen';
import Edit from '@icon-park/svg/es/icons/Edit';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Delete from '@icon-park/svg/es/icons/Delete';
import Camera from '@icon-park/svg/es/icons/CameraOne';
import Download from '@icon-park/svg/es/icons/Download';
import Volume from '@icon-park/svg/es/icons/VolumeNotice';
import VolumeMute from '@icon-park/svg/es/icons/VolumeMute';
import { Downloads, manifest } from '../downloads.js';
import { button as studioButton, insertStudioLibrary, mountStudioPanels } from '../../authoring/panels.js';
import { glyph, icon } from '../../ui/lite-icons.js';
import { bindPlaybackControls, playbackControls, playbackTime } from '../../ui/playback-controls.js';
import { toggleField } from '../../ui/toggle-field.js';
import { loadingStepRows, updateLoadingStep, updateLoadingSteps } from '../../ui/loading-step.js';
import { drawSkeleton, skeletonColors } from '../../vision/skeleton-overlay.js';
import { fingertips, handEdges, sampleHand } from './hand-skeleton.js';
import { videoWorkspace } from './workspace.js';
import { mountWorkspace } from '../../authoring/workspace.js';
import { createStudioRuntime } from '../D01_motion_generation/studio/runtime.js';
import { mountEffectors } from '../../authoring/effectors.js';
import { createTopbar } from '../../ui/topbar.js';
import { edgeViewport, horizontalWheel, observeScrollEdges } from '../../ui/list.js';
import '../../notebook/style.css';
import { createTrackSampler } from './trajectory.js';
import { projectSkeleton, skeletonWidth } from './skeleton.js';

export const intro = { zh: zhIntro, en: enIntro };
const scene = 'D03_video_imitation';
const directory = `scenes/${scene}/`;
const asset = (name) => manifest[directory + name].url;
const films = [
  {
    id: 'rink',
    title: 'The Rink',
    year: '1916',
    get credit() {
      return msg.video.chaplin;
    },
    duration: 37.996,
    aspect: 4 / 3,
    hasAudio: false,
    get description() {
      return msg.video.rinkDescription;
    },
  },
  {
    id: 'speech',
    title: 'The Speech: Function of Gestures',
    year: '1950',
    credit: 'Centron Corporation',
    duration: 22,
    aspect: 4 / 3,
    hasAudio: true,
    get description() {
      return msg.video.speechDescription;
    },
  },
  {
    id: 's22',
    get title() {
      return msg.video.motivation;
    },
    credit: 'Dan Pink · TED',
    duration: 13,
    aspect: 16 / 9,
    hasAudio: false,
    get description() {
      return msg.video.motivationDescription;
    },
  },
  {
    id: 's12',
    get title() {
      return msg.video.listening;
    },
    credit: 'Julian Treasure · TED',
    duration: 10,
    aspect: 16 / 9,
    hasAudio: false,
    get description() {
      return msg.video.listeningDescription;
    },
  },
  {
    id: 's34',
    get title() {
      return msg.video.outbreak;
    },
    year: '2015',
    get credit() {
      return msg.video.gates;
    },
    duration: 10,
    aspect: 16 / 9,
    hasAudio: false,
    get description() {
      return msg.video.outbreakDescription;
    },
  },
  {
    id: 'm30',
    get title() {
      return msg.video.musicMan;
    },
    year: '1962',
    credit: 'The Music Man',
    duration: 12,
    aspect: 16 / 9,
    hasAudio: false,
    get description() {
      return msg.video.musicDescription;
    },
  },
  {
    id: 'm31',
    get title() {
      return msg.video.stormyWeather;
    },
    year: '1943',
    credit: 'Stormy Weather · Cab Calloway',
    duration: 10,
    aspect: 16 / 9,
    hasAudio: false,
    get description() {
      return msg.video.stormDescription;
    },
  },
].map((film) => Object.assign(film, { poster: asset(film.id + '.webp') }));
const steps = [
  {
    stage: 'video',
    get label() {
      return msg.video.preparing;
    },
    weight: 5,
  },
  {
    stage: 'models',
    get label() {
      return msg.video.models;
    },
    weight: 15,
  },
  {
    stage: 'image',
    get label() {
      return msg.video.detecting;
    },
    weight: 0,
    compute: true,
  },
  {
    stage: 'image',
    get label() {
      return msg.video.tracking;
    },
    weight: 55,
    compute: true,
  },
  {
    stage: 'lift',
    get label() {
      return msg.video.estimating;
    },
    weight: 20,
    compute: true,
  },
  {
    stage: 'robot',
    get label() {
      return msg.video.generating;
    },
    weight: 5,
  },
];
const chains = [
  [0, 1, 2, 3],
  [1, 4, 5, 6],
  [1, 7, 8, 9],
];
const volumeToggleMarkup = () =>
  `<button type="button" class="video-imitation-volume-toggle" aria-label="${msg.video.volume}" title="${msg.video.volume}" aria-expanded="false" aria-controls="video-imitation-volume" hidden></button>`;
const volumeControls =
  () => `<div class="video-imitation-volume" id="video-imitation-volume" role="group" aria-label="${msg.video.controls}" inert>
  <button type="button" class="video-imitation-mute"></button>
  <input type="range" min="0" max="100" step="1" aria-label="${msg.video.videoVolume}">
</div>`;

const entryMarkup = () => `<div class="video-imitation-entry" hidden>
  <input type="file" accept="video/*,.mp4,.mov,.m4v,.webm,.ogv,.mkv" hidden>
  <section class="video-imitation-upload" inert>
    <svg class="video-imitation-upload-ring" aria-hidden="true"><rect></rect><rect pathLength="100"></rect></svg>
    <header><span class="video-imitation-percent" role="progressbar" aria-label="${msg.video.progress}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></span><div class="video-imitation-file-name"><strong></strong><span></span></div></header>
    <div class="loading-steps video-imitation-progress"><ol>${loadingStepRows(steps.map(({ label, compute }) => ({ label, extra: compute ? '<small></small>' : '' })))}</ol></div>
    <p class="video-imitation-error" role="status" hidden></p>
    <button type="button" class="video-imitation-cancel">${icon('close', 18)}<span>${msg.video.cancel}</span></button>
  </section>
</div>`;

function overlay(canvas, { projected: points, projectedHands }, index, fraction) {
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!points) return;
  const start = index * skeletonWidth,
    end = Math.min(points.length - skeletonWidth, start + skeletonWidth);
  const joints = Array.from({ length: skeletonWidth / 3 }, (_, i) => {
    const a = start + i * 3,
      b = end + i * 3;
    return [
      canvas.width * (points[a] + (points[b] - points[a]) * fraction),
      canvas.height * (points[a + 1] + (points[b + 1] - points[a + 1]) * fraction),
      points[a + 2] + (points[b + 2] - points[a + 2]) * fraction,
    ];
  });
  const size = Math.max(1.5, Math.min(canvas.width / 125, canvas.height / 92));
  const hands = [0, 1].map((side) =>
    sampleHand(projectedHands, side, index, fraction, canvas.width, canvas.height),
  );
  hands.forEach((hand, side) => {
    if (!hand) return;
    const wrist = joints[chains[side + 1].at(-1)];
    wrist[0] = hand.points[0][0];
    wrist[1] = hand.points[0][1];
  });
  const bones = [],
    markers = [];
  chains.forEach((chain, side) => {
    const color = skeletonColors[side];
    for (let i = 1; i < chain.length; i++) {
      const a = joints[chain[i - 1]],
        b = joints[chain[i]];
      bones.push({ a, b, color, uncertain: chain[i - 1] === 0 || Math.min(a[2], b[2]) < 0.45 });
    }
    for (const joint of side === 0 ? chain : chain.slice(1)) {
      const point = joints[joint];
      const wrist = side && joint === chain.at(-1);
      if (!wrist || !hands[side - 1])
        markers.push({ point, color, uncertain: joint === 0 || point[2] < 0.45, tip: !!wrist });
    }
  });
  drawSkeleton(context, size, bones, markers);
  hands.forEach((hand, side) => {
    if (!hand) return;
    const { points, opacity } = hand,
      color = skeletonColors[side + 1];
    const bones = handEdges.map(([a, b]) => ({ a: points[a], b: points[b], color, opacity }));
    const markers = points.map((point, joint) => ({ point, color, opacity, tip: fingertips.has(joint) }));
    drawSkeleton(context, Math.max(1, size * 0.48), bones, markers);
  });
}

function videoCard(film, play, remove) {
  const card = document.createElement('article');
  card.className = 'video-imitation-clip';
  const button = document.createElement('button');
  button.className = 'video-imitation-thumbnail';
  button.type = 'button';
  button.setAttribute('aria-label', msg.video.play(film.title));
  button.innerHTML = `<span class="video-imitation-play">${glyph(Play, 26)}</span><small></small><time>${playbackTime(Math.round(film.duration))}</time>`;
  button.querySelector('small').textContent = film.title;
  if (film.poster) {
    const image = new Image();
    if (film.mirrored) image.className = 'is-mirrored';
    image.alt = '';
    image.src = film.poster;
    button.prepend(image);
  }
  button.onclick = () => play(film, button);
  card.append(button);
  if (remove) {
    button.querySelector('small').translate = false;
    const discard = document.createElement('button');
    discard.type = 'button';
    discard.className = 'studio-icon studio-danger video-imitation-discard';
    discard.title = msg.video.delete;
    discard.setAttribute('aria-label', msg.common.delete(film.title));
    discard.innerHTML = glyph(Delete, 17);
    discard.onclick = remove;
    card.append(discard);
  }
  return card;
}

export function createStudio({
  stage,
  environment,
  generation,
  resource,
  progress,
  onError,
  changeVariant,
  resumeMotion,
}) {
  const model = environment.scene;
  const downloads = new Downloads(resource);
  let visual, sidebar, topbar, runtime, releaseEdges;
  let catalog = films;
  let elements,
    player,
    about,
    media,
    canvas,
    controls,
    skeleton,
    closeButton,
    loading,
    file,
    add,
    entry,
    choices,
    uploadPanel,
    uploadSteps,
    uploadPercent,
    camera;
  let playback, volumeToggle, volumePopover;
  let selection,
    upload,
    disposed = false,
    previousTime = -1;
  let robot,
    robotTask,
    target,
    transition,
    lastStep,
    poseDirty = false;
  let lastVolume = 1,
    idle,
    idleStart;
  const events = new AbortController();
  const workspace = videoWorkspace(scene, films, downloads, events.signal);
  const { project } = workspace;
  const cards = new Map();
  const bridge = {
    openConnection: () => motionStream.openConnection(),
    video: true,
    welcome: {
      skill: 'motion',
      greetings: [['想精修哪段动作？', 'Which movement should we refine?']],
      ideas: () => [
        [
          '把第一段影片里的手腕抖动平滑掉，保留动作节奏。',
          'Smooth wrist jitter in the first clip without changing its timing.',
        ],
        [
          '找到视频中抬手最高的时刻，在那里加一个短暂停顿。',
          'Add a brief hold at the highest hand position.',
        ],
        [
          '把最近导入的片段做成只模仿上半身的版本，手指放松。',
          'Relax the fingers in the latest clip while preserving upper body motion.',
        ],
      ],
      recommendations: [
        [
          Play,
          ['精修动作', 'Refine motion'],
          [
            '检查最近一段动作的关节速度，修正突变并保留原始文件。',
            'Find and smooth sudden joint speed changes in the latest clip. Keep the original.',
          ],
        ],
      ],
    },
    robot: () => robot.metadata,
    list: () => catalog.map(workspace.describe),
    async load(id) {
      const { track, config } = await workspace.read(id, robot.metadata);
      return {
        id,
        scene,
        name: config.title,
        duration: config.duration,
        frames: track.frames,
        version: 1,
        path: 'videos/' + id + '/motion.npz',
        video: 'videos/' + id + '/' + config.file,
      };
    },
    async select(id) {
      const film = catalog.find((item) => item.id === id);
      if (!film) throw Error(msg.video.invalidData);
      sidebar.showLibrary();
      end(false);
      await open(film, cards.get(id).querySelector('button'), false);
    },
    reset() {
      if (!motionStream.reset()) end();
    },
  };
  function loadRobot() {
    robotTask ??= import('./motion.js')
      .then(({ prepareRobotMotion }) => {
        events.signal.throwIfAborted();
        return prepareRobotMotion(downloads, model);
      })
      .then((loaded) => {
        if (disposed) {
          loaded.dispose();
          events.signal.throwIfAborted();
        }
        robot = loaded;
        progress('simulation', 'done');
        target = new Float64Array(robot.count);
        return loaded;
      })
      .catch((error) => {
        robotTask = null;
        throw error;
      });
    return robotTask;
  }
  function displayPose(positions) {
    if (!robot) return;
    robot.applyPose(positions);
    poseDirty = true;
    stage.invalidate();
  }
  function returnToIdle() {
    idleStart = undefined;
    moveTo(idle && !motionStream.tracking ? idle(0, target) : robot.initialPositions);
  }
  function updateClock() {
    topbar.frame({ time: selection?.ready ? media.currentTime : 0 }, media.playbackRate);
  }
  function setEnvironment(real) {
    sidebar?.backend();
    topbar.environment(real);
    if (!real) updateClock();
  }
  function finishReturn(real) {
    visual.setEnvironmentGhosted(real);
    if (robot && !real && !selection) return returnToIdle();
    if (robot) displayPose(robot.initialPositions);
    if (!selection?.ready) return;
    refresh();
    if (!selection.atHome) align();
    else if (selection.playing) seek(0);
  }
  const motionStream = createMotionStream({
    async prepare() {
      const loaded = await loadRobot();
      return { joints: loaded.jointNames, home: loaded.initialPositions };
    },
    current: () => robot?.positions,
    pause() {
      transition = null;
      if (!selection) return;
      selection.playing = false;
      selection.atHome = true;
      selection.time = undefined;
      media.pause();
      if (media.readyState && media.currentTime) media.currentTime = 0;
      refresh();
    },
    preview: displayPose,
    activate(real) {
      setEnvironment(real);
      finishReturn(real);
    },
    disconnect(returning) {
      setEnvironment(false);
      if (returning) finishReturn(false);
      else {
        visual.setEnvironmentGhosted(false);
        stage.invalidate();
      }
    },
    sample() {
      const sampledAt = performance.now();
      step(sampledAt);
      if (poseDirty) stage.invalidate();
      return {
        sampledAt,
        positions: robot.positions,
        playing: !!transition || (!!selection?.ready && !media.paused && !media.ended),
      };
    },
  });
  function frameAt(time) {
    const { frames, rate } = selection.track;
    return Math.max(0, Math.min(time * rate, frames - 1));
  }
  function moveTo(pose) {
    transition = createPoseTransition(robot.positions, pose, robot.jointNames);
    lastStep = performance.now();
    if (!transition) {
      robot.applyPose(pose);
      poseDirty = true;
      resume();
    }
    stage.invalidate();
  }
  function align() {
    if (!selection?.ready || media.seeking || selection.atHome || motionStream.returning) return;
    selection.time = selection.mediaTime = media.currentTime;
    selection.sample = createTrackSampler(selection.track, selection.time, target);
    moveTo(selection.sample(selection.time));
    refresh();
  }
  function seek(time) {
    media.pause();
    selection.atHome = false;
    transition = null;
    selection.time = undefined;
    if (media.currentTime !== time) media.currentTime = time;
    if (!media.seeking) align();
  }
  function resume() {
    if (!selection?.ready || !selection.playing || transition || media.seeking || selection.time == null)
      return;
    if (media.currentTime >= media.duration) {
      selection.playing = false;
      refresh();
      return;
    }
    const current = selection;
    void media.play().catch((failure) => {
      if (selection !== current || failure.name === 'AbortError') return;
      current.playing = false;
      if (failure.name !== 'NotAllowedError') loadStatus(msg.video.unavailable);
      else refresh();
    });
  }
  function step(now = performance.now()) {
    const dt = (now - lastStep) / 1000;
    lastStep = now;
    if (transition) {
      const done = advancePoseTransition(transition, motionStream.tracking ? Math.min(0.04, dt) : dt, target);
      robot.applyPose(target);
      if (done) {
        transition = null;
        resume();
      }
    } else {
      if (!selection?.ready || media.seeking || selection.time == null || media.readyState < 2) return;
      const time = media.currentTime;
      if (media.paused && !media.ended) return;
      if (time < selection.mediaTime || (motionStream.tracking && time - selection.time > 0.12)) {
        media.pause();
        align();
        return;
      }
      if (time === selection.time || (time === selection.mediaTime && media.readyState < 3)) return;
      selection.mediaTime = time;
      if (motionStream.tracking && !media.ended) {
        const predicted = selection.time + dt * media.playbackRate;
        selection.time = predicted + (time - predicted) * (1 - Math.exp(-dt / 0.25));
      } else selection.time = time;
      robot.applyPose(selection.sample(selection.time));
    }
    poseDirty = true;
  }
  function entryState(state) {
    entry.hidden = state !== 'upload';
    choices.inert = !entry.hidden;
    uploadPanel.inert = entry.hidden;
    if (!entry.hidden) entry.scrollIntoView({ block: 'nearest' });
  }
  function draw() {
    if (!selection?.ready || media.readyState < 2) return;
    const time = media.currentTime;
    if (time === previousTime) return;
    previousTime = time;
    updateClock();
    const frame = frameAt(time),
      i = Math.floor(frame);
    if (skeleton.checked) overlay(canvas, selection.track, i, frame - i);
    playback.position(media.ended ? Math.round(time) : time, { value: time });
  }
  function breathing() {
    return idle && !selection && !transition && !motionStream.tracking && !motionStream.returning;
  }
  function renderFrame() {
    if (breathing()) {
      const now = performance.now();
      idleStart ??= now;
      robot.previewIdle(idle((now - idleStart) / 1000, target));
      poseDirty = true;
    } else if (!motionStream.tracking && !motionStream.returning) step();
    if (poseDirty) {
      visual.update({ poses: robot.snapshot() });
      poseDirty = false;
    }
    draw();
    if (breathing() || transition || (selection?.ready && !media.paused && !media.ended)) stage.invalidate();
  }
  function refresh() {
    if (!selection?.ready) return;
    player.classList.toggle('is-playing', selection.playing);
    playback.state(
      msg.video.title,
      selection.playing,
      media.ended || media.currentTime >= media.duration,
    );
    playback.seek.disabled = motionStream.returning;
    draw();
  }
  function refreshVolume() {
    if (!selection) return;
    const [button, range] = volumePopover.children;
    const silent = media.muted || media.volume === 0;
    const label = silent ? msg.video.unmute : msg.video.mute;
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
    if (
      film.hasAudio == null &&
      media.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      (media.audioTracks?.length || media.webkitAudioDecodedByteCount > 0)
    )
      film.hasAudio = true;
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
    const message = error || msg.video.preparingPlayback;
    if (status.textContent !== message) status.textContent = message;
    loading.querySelector('ol').hidden = !!error;
    updateLoadingSteps(loading.querySelector('ol').children, done);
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
    if (selection.atHome || motionStream.returning) refresh();
    else align();
  }

  function end(restore = true) {
    if (!selection) return;
    const focus = selection.button;
    showVolume(false);
    if (selection.url) URL.revokeObjectURL(selection.url);
    selection = null;
    if (!disposed) updateClock();
    media.pause();
    media.removeAttribute('src');
    media.removeAttribute('poster');
    media.load();
    player.hidden = about.hidden = true;
    elements.library.classList.remove('has-video');
    if (restore) {
      focus.focus({ preventScroll: true });
      if (robot && !motionStream.returning) returnToIdle();
    }
  }

  async function open(film, button, playing = true) {
    if (selection || !visual) return;
    const current = (selection = { film, button, playing });
    previousTime = -1;
    player.style.setProperty('--video-aspect', film.aspect);
    player.classList.remove('is-playing');
    loading.hidden = false;
    controls.hidden = true;
    skeleton.disabled = true;
    controls.innerHTML = playbackControls(film.duration, msg.video.title) + volumeControls();
    playback = bindPlaybackControls(controls);
    controls.querySelector('.demo-controls').insertAdjacentHTML('beforeend', volumeToggleMarkup());
    volumeToggle = controls.querySelector('.video-imitation-volume-toggle');
    volumePopover = controls.querySelector('.video-imitation-volume');
    if (film.poster) media.poster = film.poster;
    refreshVolume();
    loadStatus();
    about.querySelector('h2').translate = !film.imported;
    about.querySelector('h2').textContent = film.title;
    about.querySelector('small').textContent = [film.year, film.credit].filter(Boolean).join(' · ');
    about.querySelector('p').textContent = film.description || '';
    about.querySelector('p').hidden = !film.description;
    elements.library.classList.add('has-video');
    elements.library.dispatchEvent(new CustomEvent('sheetrequest', { bubbles: true, detail: 'half' }));
    player.hidden = about.hidden = false;
    closeButton.focus({ preventScroll: true });
    try {
      const { track, config, video } = await workspace.read(film.id, robot.metadata);
      if (selection !== current || disposed) return;
      current.track = track;
      player.style.setProperty('--video-aspect', config.aspect);
      current.url = URL.createObjectURL(new Blob([video], { type: config.type }));
      about.querySelector('h2').textContent = config.title;
      media.parentElement.classList.toggle('is-mirrored', !!config.mirrored);
      media.src = current.url;
      loadStatus();
    } catch (error) {
      if (selection === current && !current.failed) loadStatus(error.message);
    }
  }

  async function addVideo(source, mirrored = false) {
    if (!source || upload) return;
    const own = (upload = new AbortController()),
      url = URL.createObjectURL(source);
    const fileName = uploadPanel.querySelector('.video-imitation-file-name');
    const name = fileName.querySelector('strong'),
      extension = fileName.querySelector('span');
    const suffix = source.name.match(/\.[^.]{1,8}$/)?.[0] || '';
    name.textContent = source.name.slice(0, source.name.length - suffix.length);
    extension.textContent = suffix;
    fileName.title = source.name;
    name.scrollLeft = 0;
    const failure = uploadPanel.querySelector('.video-imitation-error');
    failure.textContent = '';
    failure.hidden = true;
    const list = uploadPanel.querySelector('ol'),
      cancel = uploadPanel.querySelector('button');
    uploadPanel.classList.remove('has-error');
    cancel.lastElementChild.textContent = msg.video.cancel;
    entryState('upload');
    if (!selection) cancel.focus({ preventScroll: true });
    let lastPercent = -1,
      lastStage,
      lastBackend;
    function progress(active, fraction, backend) {
      if (disposed || upload !== own) return;
      const index = steps.findLastIndex((step) => step.stage === active);
      const value =
        steps.slice(0, index).reduce((total, step) => total + step.weight, 0) +
        steps[index].weight * fraction;
      if (lastPercent !== value) {
        uploadPanel.style.setProperty('--upload-progress', value);
        const percent = Math.round(value);
        if (Math.round(lastPercent) !== percent) uploadPercent.setAttribute('aria-valuenow', String(percent));
        lastPercent = value;
      }
      if (lastStage === active && lastBackend === backend) return;
      lastStage = active;
      lastBackend = backend;
      uploadSteps.forEach((step, i) => {
        const current = steps[i].stage === active;
        updateLoadingStep(step, { done: i < index && !current, current });
        if (steps[i].compute) step.querySelector('small').textContent = backend || '';
      });
      list.style.setProperty('--steps-offset', Math.max(0, index - 2));
    }
    progress('video', 0);
    try {
      const { estimateVideo, hasAudioTrack, retargetVideo } = await import('./estimate.js');
      const audio = hasAudioTrack(source, own.signal).catch(() => undefined);
      const [estimated] = await Promise.all([
        estimateVideo(url, own.signal, progress, source, mirrored),
        loadRobot(),
      ]);
      const { xy, xyz, handPoints, handTracking, thumbnail, aspect } = estimated;
      const track = await retargetVideo(estimated, robot, own.signal, progress);
      const hasAudio = await audio;
      own.signal.throwIfAborted();
      Object.assign(track, projectSkeleton(xy, xyz, aspect, handPoints));
      const film = { title: source.name, duration: track.duration, aspect, mirrored, hasAudio };
      film.id = await workspace.save(source, film, track, robot.metadata, thumbnail);
      const card = cards.get(film.id);
      entryState('add');
      if (handTracking === 'missing') onError(msg.video.noHands);
      if (!selection) card.querySelector('.video-imitation-thumbnail').focus();
    } catch (error) {
      const cancelled = own.signal.aborted;
      own.abort();
      if (disposed) return;
      if (cancelled) {
        entryState('add');
        if (!selection) add.focus({ preventScroll: true });
      } else {
        failure.textContent = error.message;
        failure.hidden = false;
        uploadPanel.classList.add('has-error');
        cancel.lastElementChild.textContent = msg.video.back;
      }
    } finally {
      URL.revokeObjectURL(url);
      if (upload === own) upload = null;
    }
  }

  function clearCatalog() {
    for (const film of catalog) if (film.imported && film.poster) URL.revokeObjectURL(film.poster);
    for (const card of cards.values()) card.remove();
    cards.clear();
  }
  function renderCatalog() {
    clearCatalog();
    catalog = workspace.catalog();
    for (const film of catalog) {
      const card = videoCard(
        film,
        open,
        film.imported &&
          (async () => {
            const next =
              card.nextElementSibling?.querySelector('.video-imitation-thumbnail') ||
              card.previousElementSibling?.querySelector('.video-imitation-thumbnail');
            card.inert = true;
            next?.focus({ preventScroll: true });
            if (!motion.reduced()) {
              const height = card.getBoundingClientRect().height;
              await card
                .animate(
                  [
                    { height: `${height}px`, opacity: 1 },
                    { height: '0px', opacity: 0, marginBottom: '-12px', scale: 0.96 },
                  ],
                  { duration: 220, easing: 'ease-in-out', fill: 'forwards' },
                )
                .finished.catch(() => {});
            }
            workspace.remove(film.id);
          }),
      );
      entry.before(card);
      cards.set(film.id, card);
    }
  }
  const ready = Promise.all([
    loadRobot(),
    loadIdle().then((motion) => {
      progress('video', 'done');
      return motion;
    }),
  ]).then(([loaded, motion]) => {
    events.signal.throwIfAborted();
    idle = idlePreview(motion, loaded.jointNames);
    project.write('robot.json', JSON.stringify(loaded.metadata, null, 2), 'runtime');
    runtime = createStudioRuntime(
      environment,
      generation,
      {
        message(data) {
          if (data.type === 'environment') elements?.ui.configurePython(data.packages ? data : null);
          else if (data.type === 'download') resource(data);
          else if (data.type === 'package') {
            const label = elements?.detail.querySelector('.notebook-running-label');
            if (label) label.textContent = data.name ? msg.notebook.installing(data.name) : '';
          }
        },
        error: (error) => onError(error.message),
      },
      loaded.metadata,
    );
  });
  return {
    ready,
    resetScene: bridge.reset,
    attach(view) {
      visual = view;
      visual.reset();
      motionStream.mount(elements.interaction, topbar);
      if (resumeMotion) void bridge.select(resumeMotion);
      stage.setTick(renderFrame);
    },
    suspendMotion: motionStream.suspend,
    mount(panels) {
      elements = panels;
      const { interaction } = elements;
      mountStudioPanels(panels, scene, intro);
      const library = (elements.library = insertStudioLibrary(
        interaction,
        msg.video.list,
        edgeViewport(
          'library-viewport',
          '<div class="catalog-items video-imitation-list" data-language-group="video">' +
            entryMarkup() +
            '</div>',
        ) +
          '<div class="studio-library-buttons">' +
          studioButton('import', msg.video.import, Download, 'studio-import-button') +
          studioButton('record', msg.recording.record, Camera, 'primary') +
          '</div>',
      ));
      elements.libraryTitle = msg.video.list;
      elements.leaveLibrary = () => {
        if (selection) {
          end(false);
          returnToIdle();
        }
      };
      topbar = createTopbar({ interaction, resetScene: bridge.reset });
      mountEffectors(
        topbar,
        environment,
        (variant) => changeVariant(variant, selection?.film.id),
        () => upload || motionStream.connected,
      );
      const status = () => ({
        backend: motionStream.tracking ? 'real' : 'sim',
        ready: !!robot && !disposed,
        busy: !!upload,
        robot: robot.metadata.id,
        joints: robot.jointNames,
      });
      sidebar = mountWorkspace({
        panels: elements,
        project,
        stage,
        runtime,
        status,
        motion: bridge,
        onError,
      });
      releaseEdges = observeScrollEdges(
        library.querySelector('.video-imitation-list'),
        library.querySelector('header'),
      );
      entry = library.querySelector('.video-imitation-entry');
      choices = library.querySelector('.studio-library-buttons');
      add = choices.querySelector('[data-studio=record]');
      file = library.querySelector('input');
      uploadPanel = library.querySelector('.video-imitation-upload');
      uploadSteps = [...uploadPanel.querySelectorAll('li')];
      uploadPercent = uploadPanel.querySelector('.video-imitation-percent');
      const name = uploadPanel.querySelector('strong');
      name.translate = false;
      const updateName = () => {
        const remaining = name.scrollWidth - name.clientWidth;
        name.tabIndex = remaining > 1 ? 0 : -1;
        name.classList.toggle('fade-start', name.scrollLeft > 1);
        name.classList.toggle('fade-end', remaining - name.scrollLeft > 1);
      };
      const nameObserver = new ResizeObserver(updateName),
        textObserver = new MutationObserver(updateName);
      nameObserver.observe(name);
      textObserver.observe(name, { childList: true });
      events.signal.addEventListener(
        'abort',
        () => {
          nameObserver.disconnect();
          textObserver.disconnect();
        },
        { once: true },
      );
      name.onscroll = updateName;
      horizontalWheel(name);
      renderCatalog();
      const unsubscribe = project.subscribe((changes, origin) => {
        if (origin === 'runtime') return;
        if ([...changes.keys()].some((path) => /^videos\/[^/]+\/(metadata\.json|poster\.webp)$/.test(path)))
          renderCatalog();
      });
      events.signal.addEventListener('abort', unsubscribe, { once: true });
      choices.querySelector('[data-studio=import]').onclick = () => file.click();
      add.onclick = async () => {
        if (camera) {
          camera.open();
          entryState('add');
          return;
        }
        try {
          const { createVideoCamera } = await import('./camera.js');
          if (disposed || camera) return;
          camera = createVideoCamera(
            (recording) => addVideo(recording, true),
            () => add.focus({ preventScroll: true }),
          );
          camera.open();
          entryState('add');
        } catch {
          onError(msg.video.cameraFailed);
        }
      };
      file.onchange = () => {
        const source = file.files[0];
        file.value = '';
        void addVideo(source);
      };
      uploadPanel.querySelector('button').onclick = () => {
        if (upload) upload.abort();
        else {
          entryState('add');
          add.focus({ preventScroll: true });
        }
      };
      document.addEventListener(
        'pointerdown',
        (event) => {
          if (
            volumePopover &&
            !volumePopover.inert &&
            !volumePopover.contains(event.target) &&
            !volumeToggle.contains(event.target)
          )
            showVolume(false);
        },
        { signal: events.signal },
      );

      player = document.createElement('section');
      player.className = 'video-imitation-player';
      player.dataset.languageGroup = 'video';
      player.hidden = true;
      player.setAttribute('aria-label', msg.video.player);
      player.innerHTML = `<div class="video-imitation-surface"><div class="video-imitation-media"><video playsinline preload="auto" aria-label="${msg.video.original}"></video><canvas aria-hidden="true"></canvas></div><div class="video-imitation-actions"><button type="button" class="demo-collapse visible" aria-label="${msg.video.close}" title="${msg.video.close}">${icon('close', 22)}</button>${toggleField('show-skeleton', msg.video.skeleton, { checked: true })}</div><div class="video-imitation-loading" role="status" hidden><strong></strong><ol>${loadingStepRows([msg.video.trajectory, msg.video.buffering].map((label) => ({ label })))}</ol></div><div class="video-imitation-controls video-imitation-playback" hidden></div></div>`;
      about = document.createElement('section');
      about.className = 'video-imitation-about';
      about.hidden = true;
      about.innerHTML = '<header><h2></h2><small></small></header><p></p>';
      const shortcuts = document.createElement('div');
      shortcuts.className = 'video-shortcuts';
      shortcuts.innerHTML =
        studioButton('refine', msg.video.refine, Edit, 'primary') +
        studioButton('files', msg.createMode.workspace, Folder);
      shortcuts.children[0].onclick = () => {
        const id = selection.film.id;
        sidebar.showAgent();
        sidebar.suggest('$motion ' + msg.video.refinePrompt(id));
      };
      shortcuts.children[1].onclick = () => sidebar.reveal('videos/' + selection.film.id + '/metadata.json');
      about.append(shortcuts);
      library.append(player, about);
      media = player.querySelector('video');
      canvas = player.querySelector('canvas');
      controls = player.querySelector('.video-imitation-controls');
      loading = player.querySelector('.video-imitation-loading');
      skeleton = player.querySelector('[name=show-skeleton]');
      closeButton = player.querySelector('.video-imitation-actions button');
      closeButton.onclick = () => end();
      skeleton.onchange = () => {
        canvas.hidden = !skeleton.checked;
        previousTime = -1;
        draw();
      };
      function sizeVideo() {
        if (!selection || !media.videoWidth || !media.videoHeight) return;
        player.style.setProperty('--video-aspect', media.videoWidth / media.videoHeight);
        const scale = Math.min(1, 960 / Math.max(media.videoWidth, media.videoHeight));
        canvas.width = Math.max(1, Math.round(media.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(media.videoHeight * scale));
        previousTime = -1;
        draw();
      }
      updateClock();
      media.onratechange = updateClock;
      media.onresize = sizeVideo;
      media.onloadedmetadata = () => {
        sizeVideo();
        playback.duration(media.duration, Math.round(media.duration));
      };
      media.onloadeddata = refreshVolume;
      media.onplaying = refreshVolume;
      media.onvolumechange = refreshVolume;
      media.ontimeupdate = () => {
        if (selection && selection.film.hasAudio == null && media.webkitAudioDecodedByteCount > 0)
          refreshVolume();
      };
      media.oncanplay = () => {
        if (!selection?.failed) loadStatus();
      };
      media.onseeking = () => {
        if (!selection?.ready || !media.seeking) return;
        media.pause();
        transition = null;
        selection.time = undefined;
      };
      media.onseeked = () => {
        if (selection?.ready && selection.time == null) align();
      };
      media.onplay = () => {
        refresh();
        stage.invalidate();
      };
      media.onpause = () => {
        refresh();
        stage.invalidate();
      };
      media.onended = () => {
        if (!selection?.ready || !media.ended) return;
        if (selection.playing && !motionStream.tracking && !motionStream.returning) {
          displayPose(selection.sample(media.duration));
          seek(0);
        } else selection.playing = false;
        refresh();
        stage.invalidate();
      };
      media.onerror = () => loadStatus(msg.video.failed);
      controls.onclick = (event) => {
        if (!selection?.ready) return;
        if (event.target.closest('.video-imitation-volume-toggle')) {
          showVolume(volumePopover.inert);
          return;
        }
        if (event.target.closest('.video-imitation-mute')) {
          if (media.volume === 0) {
            media.volume = lastVolume;
            media.muted = false;
          } else media.muted = !media.muted;
          return;
        }
        if (!event.target.closest('.demo-toggle')) return;
        selection.playing = !selection.playing;
        if (motionStream.returning) return refresh();
        if (!selection.playing) media.pause();
        else if (selection.atHome || media.ended || media.currentTime >= media.duration) seek(0);
        else if (!transition) align();
        refresh();
      };
      controls.oninput = ({ target }) => {
        if (!selection?.ready) return;
        if (target.matches('.demo-seek')) seek(Number(target.value));
        else if (target.matches('.video-imitation-volume input')) {
          media.volume = Number(target.value) / 100;
          media.muted = false;
        }
      };
      document.addEventListener(
        'keydown',
        (event) => {
          if (event.key !== 'Escape') return;
          if (volumePopover && !volumePopover.inert) {
            event.preventDefault();
            showVolume(false);
            volumeToggle.focus({ preventScroll: true });
            return;
          }
          if (selection) {
            event.preventDefault();
            end();
          }
        },
        { signal: events.signal },
      );
    },
    dispose({ preserveUI = false } = {}) {
      disposed = true;
      sidebar?.freeze();
      topbar?.dispose();
      releaseEdges?.();
      motionStream.dispose();
      visual?.setEnvironmentGhosted(false);
      upload?.abort();
      downloads.cancel();
      events.abort();
      camera?.dispose();
      end(false);
      runtime?.dispose();
      robot?.dispose();
      clearCatalog();
      const release = () => {
        sidebar?.dispose();
        elements?.library?.remove();
      };
      if (preserveUI) return release;
      release();
    },
  };
}
