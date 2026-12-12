import { msg } from '../language.js';
import Close from '@icon-park/svg/es/icons/Close';
import ZoomIn from '@icon-park/svg/es/icons/ZoomIn';
import { glyph } from '../lite-icons.js';
import { observeTheme } from '../theme.js';
import './image-preview.css';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const defaultScale = .8;
const springFrequency = 15.5;
const dampingRate = springFrequency * .78;
const angularFrequency = Math.sqrt(springFrequency ** 2 - dampingRate ** 2);
const springPush = .25;
const impulseDecay = 12;
const impulseResponse = springFrequency ** 2 / ((impulseDecay - dampingRate) ** 2 + angularFrequency ** 2);
const poseKeys = ['x', 'y', 'logWidth', 'logHeight'];

function pose({ left, top, width, height }, appearance) {
  return { x: left + width / 2, y: top + height / 2, logWidth: Math.log(width), logHeight: Math.log(height), appearance };
}

function advanceSpring(position, velocity, impulse, target, elapsed) {
  const phase = angularFrequency * elapsed;
  const decay = Math.exp(-dampingRate * elapsed);
  const cosine = Math.cos(phase) * decay;
  const sine = Math.sin(phase) * decay / angularFrequency;
  const impulseRemaining = Math.exp(-impulseDecay * elapsed);
  let settled = true;
  for (const key of Object.keys(target)) {
    const response = impulse[key] * impulseResponse;
    const displacement = position[key] - target[key] - response;
    const speed = velocity[key] + impulseDecay * response;
    impulse[key] *= impulseRemaining;
    const remaining = impulse[key] * impulseResponse;
    position[key] = target[key] + displacement * (cosine + dampingRate * sine) + speed * sine + remaining;
    velocity[key] = speed * (cosine - dampingRate * sine) - displacement * springFrequency ** 2 * sine - impulseDecay * remaining;
    const units = key === 'appearance' ? 100 : key.startsWith('log') ? Math.exp(target[key]) : 1;
    if (Math.max(Math.abs(position[key] - target[key]), Math.abs(impulse[key])) * units > .15 || Math.abs(velocity[key]) * units > 3) settled = false;
  }
  return settled;
}

function easeToEdge(value, start, end) {
  const band = Math.min(16, (end - start) / 2);
  if (band <= 0) return start;
  const remaining = Math.min(value - start, end - value);
  if (remaining >= band) return value;
  const t = Math.max(0, remaining / band);
  const offset = band * t ** 3 * (6 - t * (8 - 3 * t));
  return value < (start + end) / 2 ? start + offset : end - offset;
}

function anchoredOffset(center, size, viewport, margin) {
  const midpoint = (viewport - size) / 2;
  const space = Math.max(0, midpoint - margin);
  return midpoint + easeToEdge(center - viewport / 2, -space, space);
}

export function renderOutputImage(src) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'notebook-output-image';
  button.setAttribute('aria-label', msg.notebook.enlarge);
  button.setAttribute('aria-haspopup', 'dialog');
  button.innerHTML = `<img alt="${msg.notebook.image}" draggable="false">${glyph(ZoomIn, 26)}`;
  button.firstElementChild.src = src;
  return button;
}

function luminance(data, index) {
  const linear = (channel) => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  };
  return .2126 * linear(data[index]) + .7152 * linear(data[index + 1]) + .0722 * linear(data[index + 2]);
}

function edgeTone(image) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const sampleCount = 16;
  const size = sampleCount + 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return '';
  context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--page-bg').trim();
  context.fillRect(0, 0, size, size);
  context.drawImage(image, 0, 0, width, 1, 1, 0, sampleCount, 1);
  context.drawImage(image, 0, height - 1, width, 1, 1, size - 1, sampleCount, 1);
  context.drawImage(image, 0, 0, 1, height, 0, 1, 1, sampleCount);
  context.drawImage(image, width - 1, 0, 1, height, size - 1, 1, 1, sampleCount);
  const { data } = context.getImageData(0, 0, size, size);
  const background = luminance(data, 0);
  let lowContrast = 0;
  let edgeBrightness = 0;
  const edges = [[1, 1, width], [size * (size - 1) + 1, 1, width], [size, size, height], [2 * size - 1, size, height]];
  for (const [start, stride, length] of edges) {
    const weight = length / sampleCount;
    for (let i = 0; i < sampleCount; i++) {
      const brightness = luminance(data, (start + i * stride) * 4);
      const contrast = (Math.max(brightness, background) + .05) / (Math.min(brightness, background) + .05);
      if (contrast >= 1.5) continue;
      lowContrast += weight;
      edgeBrightness += weight * brightness;
    }
  }
  if (lowContrast < (width + height) * 2 / 3) return '';
  return edgeBrightness / lowContrast > .18 ? 'dark' : 'light';
}

export function createImagePreview(detail, onOpen) {
  const dialog = document.createElement('dialog');
  dialog.className = 'notebook-image-preview';
  dialog.setAttribute('aria-label', msg.notebook.preview);
  dialog.innerHTML = `<div class="notebook-image-blur" aria-hidden="true"></div>
    <div class="notebook-image-blur notebook-image-blur-middle" aria-hidden="true"></div>
    <div class="notebook-image-blur notebook-image-blur-center" aria-hidden="true"></div>
    <div class="notebook-image-shade" aria-hidden="true"></div>
    <div class="notebook-image-frame">
      <button class="notebook-image-close" type="button" aria-label="${msg.notebook.closePreview}" autofocus>${glyph(Close, 20)}</button>
    </div>`;
  const frame = dialog.querySelector('.notebook-image-frame');
  const close = frame.querySelector('button');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let source, image, placeholder, hiddenSource, output, displayId, anchor, bounds;
  let targetScale, position, velocity, impulse, target, lastFrame, animationFrame = 0;
  const outputObserver = new MutationObserver(syncSourceVisibility);

  function updateEdge() {
    const tone = edgeTone(image);
    if (tone) frame.dataset.edge = tone;
    else delete frame.dataset.edge;
  }

  const unobserveTheme = observeTheme(() => {
    if (dialog.dataset.state === 'open') updateEdge();
  });

  function currentSource() {
    if (source.isConnected) return source;
    if (!output || !displayId) return null;
    const block = [...output.children].find((child) => child.dataset.display === displayId);
    return block?.querySelector('.notebook-output-image');
  }

  function syncSourceVisibility() {
    const button = currentSource();
    if (button === hiddenSource) return;
    if (hiddenSource) delete hiddenSource.dataset.previewSource;
    hiddenSource = button;
    if (button) button.dataset.previewSource = '';
  }

  function render() {
    const { x: centerX, y: centerY, logWidth, logHeight, appearance } = position;
    const width = Math.exp(logWidth), height = Math.exp(logHeight);
    const left = centerX - width / 2, top = centerY - height / 2;
    dialog.style.setProperty('--preview-appearance', clamp(appearance, 0, 1));
    const values = {
      left, top, width, height, 'center-x': centerX, 'center-y': centerY,
      'halo-x': width / 2 + bounds.width * .54,
      'halo-y': height / 2 + bounds.height * .62,
    };
    for (const [key, value] of Object.entries(values)) dialog.style.setProperty(`--preview-${key}`, `${value}px`);
  }

  function measure() {
    const width = dialog.clientWidth, height = dialog.clientHeight;
    const margin = clamp(Math.min(width, height) * .04, 12, 32);
    const { naturalWidth: imageWidth, naturalHeight: imageHeight } = image;
    const maximum = Math.min((width - margin * 2) / imageWidth, (height - margin * 2) / imageHeight);
    bounds = { width, height, margin, minimum: Math.min(defaultScale, maximum), maximum };
  }

  function previewTarget() {
    const { width: viewportWidth, height: viewportHeight, margin } = bounds;
    const width = image.naturalWidth * targetScale, height = image.naturalHeight * targetScale;
    const left = anchoredOffset(anchor.left + anchor.width / 2, width, viewportWidth, margin);
    const top = anchoredOffset(anchor.top + anchor.height / 2, height, viewportHeight, margin);
    return pose({ left, top, width, height }, 1);
  }

  function animate(now) {
    animationFrame = 0;
    const elapsed = Math.max(0, now - lastFrame) / 1000;
    lastFrame = Math.max(lastFrame, now);
    if (dialog.dataset.state === 'closing') target = returnTarget();
    if (reducedMotion.matches || advanceSpring(position, velocity, impulse, target, elapsed)) {
      position = { ...target };
      for (const key of Object.keys(velocity)) velocity[key] = impulse[key] = 0;
      render();
      if (dialog.dataset.state === 'closing') finishClose();
    } else {
      render();
      animationFrame = requestAnimationFrame(animate);
    }
  }

  function retarget(next, push = 0) {
    const now = performance.now();
    if (animationFrame && !reducedMotion.matches) {
      advanceSpring(position, velocity, impulse, target, Math.max(0, now - lastFrame) / 1000);
    }
    for (const key of poseKeys) impulse[key] += (next[key] - target[key]) * push;
    target = next;
    lastFrame = now;
    if (reducedMotion.matches) {
      cancelAnimationFrame(animationFrame);
      animate(now);
      return;
    }
    if (animationFrame) return;
    animationFrame = requestAnimationFrame(animate);
  }

  function zoomBy(delta) {
    const scale = clamp(targetScale * Math.exp(delta), bounds.minimum, bounds.maximum);
    if (scale === targetScale) return;
    targetScale = scale;
    retarget(previewTarget(), springPush);
  }

  function open(event) {
    const button = event.target.closest('.notebook-output-image');
    if (!button || dialog.open) return;
    const thumbnail = button.querySelector('img');
    if (!thumbnail?.naturalWidth) return;
    anchor = thumbnail.getBoundingClientRect();
    if (!anchor.width || !anchor.height) return;
    source = button;
    image = thumbnail;
    output = button.closest('.cell-output');
    displayId = button.closest('[data-display]')?.dataset.display;
    placeholder = document.createElement('span');
    placeholder.className = 'notebook-output-image-placeholder';
    placeholder.style.width = `${thumbnail.naturalWidth}px`;
    placeholder.style.aspectRatio = `${thumbnail.naturalWidth} / ${thumbnail.naturalHeight}`;
    placeholder.setAttribute('aria-hidden', 'true');
    thumbnail.replaceWith(placeholder);
    frame.prepend(image);
    syncSourceVisibility();
    if (output && displayId) outputObserver.observe(output, { childList: true });
    updateEdge();
    document.body.append(dialog);
    onOpen();
    dialog.showModal();
    measure();
    dialog.dataset.state = 'open';
    targetScale = bounds.minimum;
    position = pose(anchor, 0);
    velocity = { x: 0, y: 0, logWidth: 0, logHeight: 0, appearance: 0 };
    impulse = { ...velocity };
    target = { ...position };
    render();
    retarget(previewTarget(), springPush);
  }

  function returnTarget() {
    syncSourceVisibility();
    const destination = hiddenSource === source ? placeholder : hiddenSource?.querySelector('img');
    const rect = destination?.getBoundingClientRect();
    const visible = rect?.width && rect.height
      && rect.right > 0 && rect.left < bounds.width && rect.bottom > 0 && rect.top < bounds.height;
    frame.classList.toggle('is-fading', !visible);
    return visible ? pose(rect, 0) : { ...target, appearance: 0 };
  }

  function dismiss() {
    if (dialog.dataset.state !== 'open') return;
    const next = returnTarget();
    dialog.dataset.state = 'closing';
    retarget(next, springPush);
  }

  function finishClose() {
    const button = currentSource();
    outputObserver.disconnect();
    if (button === source) placeholder.replaceWith(image);
    else image.remove();
    if (hiddenSource) delete hiddenSource.dataset.previewSource;
    dialog.close();
    dialog.remove();
    dialog.removeAttribute('data-state');
    frame.classList.remove('is-fading');
    source = image = placeholder = hiddenSource = output = null;
    button?.focus({ preventScroll: true });
  }

  function resize() {
    if (!dialog.open) return;
    measure();
    if (dialog.dataset.state !== 'open') return;
    targetScale = clamp(targetScale, bounds.minimum, bounds.maximum);
    retarget(previewTarget());
  }
  detail.addEventListener('click', open);
  window.addEventListener('resize', resize);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); dismiss(); });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || close.contains(event.target)) dismiss();
  });
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (dialog.dataset.state !== 'open' || !['+', '=', '-'].includes(event.key)) return;
    event.preventDefault();
    zoomBy(event.key === '-' ? -.16 : .16);
  });
  dialog.addEventListener('wheel', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (dialog.dataset.state !== 'open') return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? dialog.clientHeight : 1;
    zoomBy(clamp(event.deltaY * unit, -160, 160) * -.002);
  }, { passive: false });

  return {
    dispose() {
      detail.removeEventListener('click', open);
      window.removeEventListener('resize', resize);
      unobserveTheme();
      cancelAnimationFrame(animationFrame);
      if (dialog.open) finishClose();
      dialog.remove();
    },
  };
}
