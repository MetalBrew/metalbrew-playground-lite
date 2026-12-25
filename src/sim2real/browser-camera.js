import { msg } from '../locales/index.js';

export async function openCamera(deviceId) {
  if (!navigator.mediaDevices?.getUserMedia) throw Error(msg.camera.secureContext);
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' }),
      width: { ideal: 1280, max: 1280 },
      height: { ideal: 720, max: 720 },
      frameRate: { ideal: 30, max: 30 },
    },
  });
  const [track] = stream.getVideoTracks();
  track.contentHint = 'motion';
  return stream;
}

export async function cameraInputs() {
  if (!navigator.mediaDevices?.enumerateDevices) throw Error(msg.camera.secureContext);
  return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
}

// The browser already applies the device orientation. Only add the user's offset.
export function drawCamera({ video, rotation }, context) {
  const { videoWidth: w, videoHeight: h } = video;
  const { canvas } = context;
  const [width, height] = rotation % 180 ? [h, w] : [w, h];
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  context.save();
  context.translate(width / 2, height / 2);
  context.rotate((rotation * Math.PI) / 180);
  context.drawImage(video, -w / 2, -h / 2);
  context.restore();
}

export function watchVideo(video, update) {
  let handle;
  function frame(now) {
    if (video.readyState >= 2) update(now);
    handle = video.requestVideoFrameCallback
      ? video.requestVideoFrameCallback(frame)
      : requestAnimationFrame(frame);
  }
  frame(performance.now());
  return () => {
    if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(handle);
    else cancelAnimationFrame(handle);
  };
}
