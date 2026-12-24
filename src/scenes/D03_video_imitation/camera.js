import { bindDialog } from '../../ui/dialog.js';
import { msg } from '../../locales/index.js';
import './camera.css';
import Check from '@icon-park/svg/es/icons/Check';
import { glyph, icon } from '../../ui/lite-icons.js';
import { bindPlaybackControls, playbackControls, playbackTime } from '../../ui/playback-controls.js';
import { loadingStepContent, updateLoadingStep } from '../../ui/loading-step.js';
import { key } from '../../teleop/controls.js';
import { cameraAccessError } from '../../vision/camera-access.js';

async function finalizeRecording(blob) {
  const {
    BlobSource,
    BufferTarget,
    Conversion,
    Input,
    MP4,
    Mp4OutputFormat,
    Output,
    WEBM,
    WebMOutputFormat,
  } = await import('mediabunny');
  const mp4 = blob.type.startsWith('video/mp4');
  const input = new Input({ source: new BlobSource(blob), formats: [MP4, WEBM] });
  const target = new BufferTarget();
  const output = new Output({ format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target });
  try {
    const conversion = await Conversion.init({ input, output });
    if (!conversion.isValid) throw new Error(msg.recording.format);
    await conversion.execute();
    return new File(
      [target.buffer],
      msg.recording.filename(
        new Date().toLocaleTimeString(document.documentElement.lang, { hour12: false }).replaceAll(':', ''),
        mp4 ? 'mp4' : 'webm',
      ),
      { type: mp4 ? 'video/mp4' : 'video/webm' },
    );
  } finally {
    input.dispose();
  }
}

export function createVideoCamera(onConfirm, onClose) {
  const dialog = document.createElement('dialog');
  dialog.className = 'video-imitation-camera';
  dialog.setAttribute('aria-labelledby', 'video-imitation-camera-title');
  dialog.innerHTML = `
    <video class="video-imitation-camera-live" autoplay muted playsinline aria-label="${msg.recording.camera}"></video>
    <video class="video-imitation-camera-review" playsinline preload="auto" aria-label="${msg.recording.preview}"></video>
    <header>
      <h2 id="video-imitation-camera-title">${msg.recording.record}</h2>
      <button type="button" class="demo-collapse visible video-imitation-camera-close" aria-label="${msg.recording.close}" title="${msg.recording.close}" autofocus>${icon('close', 22)}</button>
      <div class="video-imitation-camera-actions" hidden>
        <button type="button" aria-label="${msg.recording.retry}" title="${msg.recording.retry}">${icon('refresh', 22)}</button>
        <button type="button" class="video-imitation-camera-confirm primary">${msg.recording.confirm(glyph(Check, 21))}</button>
      </div>
    </header>
    <div class="video-imitation-camera-status" role="status"></div>
    <button type="button" class="video-imitation-camera-retry primary" hidden>${msg.recording.retryWithIcon(icon('refresh', 22))}</button>
    <div class="video-imitation-camera-recording" hidden>
      <button type="button" class="video-imitation-camera-record" aria-label="${msg.recording.start}"><span></span><i aria-hidden="true"></i></button>
      <span class="video-imitation-camera-shortcut">${key('␣')}<span>${msg.recording.toggle}</span></span>
    </div>
    <div class="video-imitation-camera-controls video-imitation-playback" hidden></div>`;
  const modal = bindDialog(dialog, close);
  const live = dialog.querySelector('.video-imitation-camera-live');
  const review = dialog.querySelector('.video-imitation-camera-review');
  const closeButton = dialog.querySelector('.video-imitation-camera-close');
  const actions = dialog.querySelector('.video-imitation-camera-actions');
  const [retake, confirm] = actions.querySelectorAll('button');
  const controls = dialog.querySelector('.video-imitation-camera-controls');
  const recording = dialog.querySelector('.video-imitation-camera-recording');
  const record = recording.querySelector('button');
  const clock = record.querySelector('span');
  const status = dialog.querySelector('.video-imitation-camera-status');
  const retry = dialog.querySelector('.video-imitation-camera-retry');
  let request = 0,
    stream,
    recorder,
    timer,
    video,
    url,
    playback;

  function fitCameraFrame(media) {
    const { videoWidth, videoHeight } = media;
    if (videoWidth && videoHeight) dialog.style.setProperty('--camera-aspect', videoWidth / videoHeight);
  }

  function setState(state, message = '') {
    dialog.dataset.state = state;
    const reviewing = state === 'review';
    const canRecord = state === 'live' || state === 'recording';
    closeButton.hidden = reviewing;
    actions.hidden = controls.hidden = !reviewing;
    recording.hidden = !canRecord;
    status.hidden = !message;
    retry.hidden =
      state !== 'error' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined';
    updateLoadingStep(status, { active: state === 'opening' || state === 'processing' });
    status.innerHTML = message ? loadingStepContent('') : '';
    if (message) status.lastElementChild.textContent = message;
    record.setAttribute('aria-label', state === 'recording' ? msg.recording.stop : msg.recording.start);
  }

  function stopCamera() {
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    live.srcObject = null;
  }

  function reset() {
    request++;
    clearInterval(timer);
    if (recorder?.state === 'recording') recorder.stop();
    recorder = null;
    stopCamera();
    review.pause();
    review.removeAttribute('src');
    review.load();
    if (url) URL.revokeObjectURL(url);
    video = url = null;
  }

  function close() {
    modal.close();
    reset();
    onClose();
  }

  async function startCamera() {
    reset();
    const current = request;
    setState('opening', msg.recording.opening);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setState('error', window.isSecureContext ? msg.recording.unsupported : msg.recording.secureContext);
      closeButton.focus();
      return;
    }
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (current !== request) {
        camera.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = camera;
      live.srcObject = stream;
      await live.play();
      if (current !== request) return;
      fitCameraFrame(live);
      setState('live');
      record.focus({ preventScroll: true });
    } catch (error) {
      if (current !== request) return;
      stopCamera();
      setState('error', cameraAccessError(error));
      retry.focus();
    }
  }

  function showRecording() {
    const current = request,
      chunks = [];
    const fail = (message) => {
      if (current !== request) return;
      reset();
      setState('error', message);
      closeButton.focus();
    };
    try {
      const mimeType = ['video/webm;codecs=vp8', 'video/mp4', 'video/webm'].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      recorder.onerror = () => fail(msg.recording.interrupted);
      recorder.onstop = async () => {
        if (current !== request) return;
        clearInterval(timer);
        stopCamera();
        setState('processing', msg.recording.preparing);
        closeButton.focus({ preventScroll: true });
        try {
          const blob = new Blob(chunks, { type: chunks[0]?.type || recorder.mimeType });
          if (!blob.size) throw new Error(msg.recording.empty);
          const file = await finalizeRecording(blob);
          if (current !== request) return;
          video = file;
          url = URL.createObjectURL(file);
          controls.innerHTML = playbackControls(0, msg.recording.preview, { disabled: true });
          review.src = url;
        } catch {
          fail(msg.recording.unreadable);
        }
      };
      recorder.start();
      const start = performance.now();
      const update = () => {
        clock.textContent = playbackTime((performance.now() - start) / 1000).padStart(5, '0');
      };
      update();
      timer = setInterval(update, 150);
      setState('recording');
    } catch {
      fail(msg.recording.startFailed);
    }
  }

  function toggleRecording() {
    if (recorder?.state === 'recording') recorder.stop();
    else if (dialog.dataset.state === 'live') showRecording();
  }

  closeButton.onclick = close;
  retry.onclick = () => {
    closeButton.focus();
    void startCamera();
  };
  retake.onclick = () => {
    closeButton.hidden = false;
    closeButton.focus({ preventScroll: true });
    void startCamera();
  };
  confirm.onclick = () => {
    const file = video;
    if (file) {
      close();
      onConfirm(file);
    }
  };
  record.onclick = toggleRecording;
  dialog.onkeydown = (event) => {
    event.stopPropagation();
    if (event.code !== 'Space' || event.target.closest('button,input')) return;
    if (dialog.dataset.state === 'live' || dialog.dataset.state === 'recording') {
      event.preventDefault();
      if (!event.repeat) toggleRecording();
    }
  };
  live.onresize = () => {
    if (stream) fitCameraFrame(live);
  };
  review.onresize = () => {
    if (dialog.dataset.state === 'review' && video) fitCameraFrame(review);
  };
  review.onloadedmetadata = () => {
    if (!dialog.open || !video) return;
    if (!Number.isFinite(review.duration) || review.duration <= 0) {
      setState('error', msg.recording.duration);
      closeButton.focus({ preventScroll: true });
      return;
    }
    fitCameraFrame(review);
    controls.innerHTML = playbackControls(review.duration, msg.recording.preview);
    playback = bindPlaybackControls(controls);
    setState('review');
    confirm.focus({ preventScroll: true });
  };
  review.ontimeupdate = () => {
    if (dialog.dataset.state !== 'review') return;
    playback.position(review.currentTime);
  };
  review.onplay =
    review.onpause =
    review.onended =
      () => {
        if (dialog.dataset.state === 'review')
          playback.state(msg.recording.preview, !review.paused, review.ended);
      };
  function playbackFailed() {
    if (!dialog.open || !video) return;
    setState('error', msg.recording.playbackFailed);
    closeButton.focus();
  }
  review.onerror = playbackFailed;
  controls.onclick = (event) => {
    if (!event.target.closest('.demo-toggle')) return;
    if (review.paused) {
      if (review.ended) review.currentTime = 0;
      const current = request;
      void review.play().catch((error) => {
        if (current === request && error.name !== 'AbortError') playbackFailed();
      });
    } else review.pause();
  };
  controls.oninput = (event) => {
    review.currentTime = Number(event.target.value);
  };

  return {
    open() {
      modal.open();
      void startCamera();
    },
    dispose() {
      modal.close({ remove: true });
      reset();
    },
  };
}
