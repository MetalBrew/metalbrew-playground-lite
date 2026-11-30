const sampleInterval = 175;
const targetDuration = 3000;
const calibrationTimeout = 5000;
const minInliers = 4;

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

export function fuseFocalSamples(samples) {
  if (samples.length < minInliers) return null;
  const values = samples.map(({ focalLength }) => Math.log(focalLength));
  const center = median(values);
  const deviations = values.map((value) => Math.abs(value - center));
  const tolerance = Math.min(.18, Math.max(.075, 3 * 1.4826 * median(deviations)));
  const inliers = samples.flatMap(({ weight }, i) => deviations[i] <= tolerance
    ? [{ value: values[i], weight }] : []);
  if (inliers.length < Math.max(minInliers, Math.ceil(samples.length * .55))) return null;
  const weight = inliers.reduce((total, sample) => total + sample.weight, 0);
  if (weight < .60 * samples.reduce((total, sample) => total + sample.weight, 0)) return null;
  const mean = inliers.reduce((total, sample) => total + sample.value * sample.weight, 0) / weight;
  const variance = inliers.reduce((total, sample) => total + sample.weight * (sample.value - mean) ** 2, 0) / weight;
  if (Math.sqrt(variance) > .09) return null;
  return { focalLength: Math.exp(mean), inliers: inliers.length };
}

export function calibrateCamera(video, width, height, onStatus) {
  const worker = new Worker(new URL('./focal-worker.js', import.meta.url), { type: 'module' });
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 360 / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const samples = [];
  const started = performance.now();
  let attempted = 0, busy = false, lastTime = NaN, stopped = false;

  function stop() {
    stopped = true;
    clearInterval(interval);
    clearTimeout(target);
    clearTimeout(deadline);
    worker.terminate();
  }
  function finish(result) {
    if (stopped) return;
    stop();
    onStatus({ state: result ? 'pending' : 'failed', result, attempted });
  }
  function settle() {
    const result = fuseFocalSamples(samples);
    if (result) finish(result);
  }
  worker.onmessage = ({ data }) => {
    if (stopped) return;
    if (data) samples.push(data);
    busy = false;
    if (performance.now() - started >= targetDuration) settle();
  };
  worker.onerror = (event) => { console.error('相机视场角校准失败', event.message); finish(null); };
  function sample() {
    if (busy || document.hidden || video.readyState < 2 || video.videoWidth !== width || video.videoHeight !== height || video.currentTime === lastTime) return;
    try {
      lastTime = video.currentTime;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      busy = true;
      attempted++;
      worker.postMessage(frame, [frame.data.buffer]);
      onStatus({ state: 'sampling', attempted });
    } catch (error) {
      console.error('无法读取校准画面', error);
      finish(null);
    }
  }
  const interval = setInterval(sample, sampleInterval);
  const target = setTimeout(settle, targetDuration);
  const deadline = setTimeout(() => finish(fuseFocalSamples(samples)), calibrationTimeout);
  sample();
  return stop;
}
