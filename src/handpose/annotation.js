import { listenWhileHeld } from './keyboard.js';

const frameLimit = 9000;

export function createGestureRecorder({ toggle, download, count, label }) {
  const frames = [];
  let available = false;
  let recording = null;
  let names = [];
  let startedAt = null;
  let pressed = false;

  function showLabel() {
    label.hidden = !recording;
    label.value = pressed ? '撮拢' : '未撮拢';
    label.dataset.state = pressed ? 'holding' : 'ready';
  }

  function showControls() {
    const full = frames.length >= frameLimit;
    toggle.disabled = !available || full;
    toggle.textContent = full ? '已达帧数上限' : recording ? '结束标注' : frames.length ? '继续标注' : '开始标注';
    download.disabled = !frames.length;
    count.value = `${frames.length} 帧`;
    showLabel();
  }

  function setPressed(value) {
    if (pressed === value) return;
    pressed = value;
    showLabel();
  }

  function stop() {
    recording = null;
    pressed = false;
    showControls();
  }

  toggle.addEventListener('click', () => {
    if (recording) {
      stop();
    } else {
      startedAt ??= performance.now();
      recording = Symbol();
      showControls();
    }
  });

  listenWhileHeld('KeyG', () => recording !== null, setPressed);

  download.addEventListener('click', () => {
    const data = { version: 1, model: 'micro-handpose@0.3.0', landmarkNames: names, frames };
    const file = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `handpose-annotations-${new Date().toISOString().replaceAll(':', '-')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  return {
    setAvailable(landmarkNames) {
      available = Boolean(landmarkNames);
      if (available) {
        names = landmarkNames;
        showControls();
      } else {
        stop();
      }
    },
    stop,
    capture(now, mediaTime) {
      if (!recording) return null;
      return { recording, timestampMs: Math.round(now - startedAt), mediaTime, pinched: pressed };
    },
    append(labelFrame, width, height, hand, sample, gripped) {
      if (!labelFrame || labelFrame.recording !== recording) return;
      const { timestampMs, mediaTime, pinched } = labelFrame;
      frames.push({
        timestampMs, mediaTime, pinched, width, height,
        handScore: hand?.score ?? null,
        handedness: hand?.handedness ?? null,
        landmarks: hand?.landmarks ?? null,
        pinchScore: sample?.closure ?? null,
        poseQuality: sample?.quality ?? null,
        predictedPinched: gripped,
      });
      if (frames.length >= frameLimit) stop();
      else {
        count.value = `${frames.length} 帧`;
        download.disabled = false;
      }
    },
  };
}
