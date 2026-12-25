import { clamp } from '../ui/math.js';
import { bindDialog } from '../ui/dialog.js';
import { createFocusBackdrop, renderFocusBackdrop } from '../ui/focus-backdrop.js';
import { createFocusMotion, focusGeometry, focusPose } from '../ui/focus-motion.js';
import { msg } from '../locales/index.js';
import Close from '@icon-park/svg/es/icons/Close';
import ZoomIn from '@icon-park/svg/es/icons/ZoomIn';
import { glyph } from '../ui/lite-icons.js';
import { observeTheme, themeColor } from '../ui/theme.js';
import './image-preview.css';

const previewZoom = 1.7;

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
  if (src) button.firstElementChild.src = src;
  return button;
}

export function renderFrame({ data, mediaType, width, height }, image = renderOutputImage()) {
  image.classList.add('agent-image');
  image.inert = !data;
  const img = image.querySelector('img');
  img.width = width;
  img.height = height;
  if (data) {
    const url = URL.createObjectURL(new Blob([data], { type: mediaType }));
    img.onload = img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }
  return image;
}

function luminance(data, index) {
  const linear = (channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(data[index]) + 0.7152 * linear(data[index + 1]) + 0.0722 * linear(data[index + 2]);
}

function edgeTone(image) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const sampleCount = 16;
  const size = sampleCount + 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return '';
  context.fillStyle = themeColor('--page-bg');
  context.fillRect(0, 0, size, size);
  context.drawImage(image, 0, 0, width, 1, 1, 0, sampleCount, 1);
  context.drawImage(image, 0, height - 1, width, 1, 1, size - 1, sampleCount, 1);
  context.drawImage(image, 0, 0, 1, height, 0, 1, 1, sampleCount);
  context.drawImage(image, width - 1, 0, 1, height, size - 1, 1, 1, sampleCount);
  const { data } = context.getImageData(0, 0, size, size);
  const background = luminance(data, 0);
  let lowContrast = 0;
  let edgeBrightness = 0;
  const edges = [
    [1, 1, width],
    [size * (size - 1) + 1, 1, width],
    [size, size, height],
    [2 * size - 1, size, height],
  ];
  for (const [start, stride, length] of edges) {
    const weight = length / sampleCount;
    for (let i = 0; i < sampleCount; i++) {
      const brightness = luminance(data, (start + i * stride) * 4);
      const contrast = (Math.max(brightness, background) + 0.05) / (Math.min(brightness, background) + 0.05);
      if (contrast >= 1.5) continue;
      lowContrast += weight;
      edgeBrightness += weight * brightness;
    }
  }
  if (lowContrast < ((width + height) * 2) / 3) return '';
  return edgeBrightness / lowContrast > 0.18 ? 'dark' : 'light';
}

export function createImagePreview(detail, onOpen) {
  const dialog = document.createElement('dialog');
  dialog.className = 'notebook-image-preview';
  dialog.setAttribute('aria-label', msg.notebook.preview);
  dialog.innerHTML = `<div class="notebook-image-frame">
      <button class="notebook-image-close" type="button" aria-label="${msg.notebook.closePreview}" autofocus>${glyph(Close, 20)}</button>
    </div>`;
  const backdrop = createFocusBackdrop();
  dialog.prepend(backdrop);
  const modal = bindDialog(dialog, dismiss);
  const frame = dialog.querySelector('.notebook-image-frame');
  const close = frame.querySelector('button');
  let source, image, placeholder, hiddenSource, output, displayId, anchor, bounds;
  let targetScale, closingPose;
  const transition = createFocusMotion(render, () => {
    if (dialog.dataset.state === 'closing') finishClose();
  });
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

  function render(position) {
    const geometry = focusGeometry(position);
    const { centerX, centerY, width, height, appearance } = geometry;
    const left = centerX - width / 2,
      top = centerY - height / 2;
    dialog.style.setProperty('--preview-appearance', appearance);
    renderFocusBackdrop(backdrop, geometry, bounds.width, bounds.height);
    const values = { left, top, width, height };
    for (const [key, value] of Object.entries(values))
      dialog.style.setProperty(`--preview-${key}`, `${value}px`);
  }

  function measure() {
    const width = dialog.clientWidth,
      height = dialog.clientHeight;
    const margin = clamp(Math.min(width, height) * 0.04, 12, 32);
    const { naturalWidth: imageWidth, naturalHeight: imageHeight } = image;
    const maximum = Math.min((width - margin * 2) / imageWidth, (height - margin * 2) / imageHeight);
    const displayed = Math.min(anchor.width / imageWidth, anchor.height / imageHeight);
    bounds = { width, height, margin, minimum: Math.min(displayed, maximum), maximum };
  }

  function previewTarget() {
    const { width: viewportWidth, height: viewportHeight, margin } = bounds;
    const width = image.naturalWidth * targetScale,
      height = image.naturalHeight * targetScale;
    const left = anchoredOffset(anchor.left + anchor.width / 2, width, viewportWidth, margin);
    const top = anchoredOffset(anchor.top + anchor.height / 2, height, viewportHeight, margin);
    return focusPose({ left, top, width, height }, 1);
  }

  function zoomBy(delta) {
    const scale = clamp(targetScale * Math.exp(delta), bounds.minimum, bounds.maximum);
    if (scale === targetScale) return;
    targetScale = scale;
    transition.retarget(previewTarget(), { push: true });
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
    placeholder.style.width = `${anchor.width}px`;
    placeholder.style.aspectRatio = `${anchor.width} / ${anchor.height}`;
    placeholder.setAttribute('aria-hidden', 'true');
    thumbnail.replaceWith(placeholder);
    frame.prepend(image);
    syncSourceVisibility();
    if (output && displayId) outputObserver.observe(output, { childList: true });
    updateEdge();
    onOpen();
    modal.open(button);
    measure();
    dialog.dataset.state = 'open';
    targetScale = Math.min(bounds.minimum * previewZoom, bounds.maximum);
    transition.start(focusPose(anchor, 0), previewTarget());
  }

  function returnTarget() {
    syncSourceVisibility();
    const destination = hiddenSource === source ? placeholder : hiddenSource?.querySelector('img');
    const rect = destination?.getBoundingClientRect();
    const visible =
      rect?.width &&
      rect.height &&
      rect.right > 0 &&
      rect.left < bounds.width &&
      rect.bottom > 0 &&
      rect.top < bounds.height;
    frame.classList.toggle('is-fading', !visible);
    if (visible) closingPose = focusPose(rect, 0);
    return closingPose;
  }

  function dismiss() {
    if (dialog.dataset.state !== 'open') return;
    closingPose = { ...previewTarget(), appearance: 0 };
    const next = returnTarget();
    dialog.dataset.state = 'closing';
    transition.retarget(next, { push: true, track: returnTarget });
  }

  function finishClose() {
    const button = currentSource();
    outputObserver.disconnect();
    if (button === source) placeholder.replaceWith(image);
    else image.remove();
    if (hiddenSource) delete hiddenSource.dataset.previewSource;
    modal.close({ restoreFocus: button, remove: true });
    dialog.removeAttribute('data-state');
    frame.classList.remove('is-fading');
    source = image = placeholder = hiddenSource = output = null;
  }

  function resize() {
    if (!dialog.open) return;
    measure();
    if (dialog.dataset.state !== 'open') return;
    targetScale = clamp(targetScale, bounds.minimum, bounds.maximum);
    transition.retarget(previewTarget());
  }
  detail.addEventListener('click', open);
  window.addEventListener('resize', resize);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || close.contains(event.target)) dismiss();
  });
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (dialog.dataset.state !== 'open' || !['+', '=', '-'].includes(event.key)) return;
    event.preventDefault();
    zoomBy(event.key === '-' ? -0.16 : 0.16);
  });
  dialog.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (dialog.dataset.state !== 'open') return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? dialog.clientHeight : 1;
      zoomBy(clamp(event.deltaY * unit, -160, 160) * -0.002);
    },
    { passive: false },
  );

  return {
    dispose() {
      detail.removeEventListener('click', open);
      window.removeEventListener('resize', resize);
      unobserveTheme();
      transition.stop();
      if (dialog.open) finishClose();
      dialog.remove();
    },
  };
}
