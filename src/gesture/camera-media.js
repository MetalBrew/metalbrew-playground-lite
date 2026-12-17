import { msg } from '../locales/index.js';
import { bindHandOverlay } from './hand-overlay.js';

const fillBleed = 36;
const fillInterval = 1000 / 15;

function contain(width, height, sourceWidth, sourceHeight) {
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const w = sourceWidth * scale, h = sourceHeight * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

function focusHand(points, frame, width, height, handSize) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const span = Math.max((right - left) * frame.width, (bottom - top) * frame.height);
  if (!span) return null;
  const scale = Math.min(handSize, width * .8, height * .8) / span;
  const w = frame.width * scale, h = frame.height * scale;
  return { x: (width - (left + right) * w) / 2, y: (height - (top + bottom) * h) / 2, width: w, height: h };
}

function mirrorFill(context, source, picture, width, height) {
  const { canvas } = context;
  const fullWidth = width + 2 * fillBleed, fullHeight = height + 2 * fillBleed;
  const scale = Math.min(1, 192 / Math.max(fullWidth, fullHeight));
  const w = Math.ceil(fullWidth * scale), h = Math.ceil(fullHeight * scale);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  context.setTransform(w / fullWidth, 0, 0, h / fullHeight, 0, 0);
  const x = picture.x + fillBleed, y = picture.y + fillBleed;
  const tileWidth = picture.width, tileHeight = picture.height;
  for (let row = Math.floor(-y / tileHeight); y + row * tileHeight < fullHeight; row++) {
    for (let col = Math.floor(-x / tileWidth); x + col * tileWidth < fullWidth; col++) {
      const flipX = col % 2 !== 0, flipY = row % 2 !== 0;
      context.save();
      try {
        context.translate(x + (col + Number(flipX)) * tileWidth, y + (row + Number(flipY)) * tileHeight);
        context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
        context.drawImage(source, 0, 0, tileWidth, tileHeight);
      } finally { context.restore(); }
    }
  }
}

export function bindCameraMedia(media) {
  const video = media.querySelector('video');
  const photo = media.querySelector('[data-camera-frame]');
  const fill = media.querySelector('[data-camera-fill]');
  const overlay = media.querySelector('[data-camera-overlay]');
  const draw = overlay && bindHandOverlay(overlay, Boolean(video));
  let width = 0, height = 0, sourceWidth = 0, sourceHeight = 0, stroke = 0, handSize = 0;
  let picture, landmarks, lastFill = -Infinity;
  let photoContext, fillContext;
  if (video) {
    video.muted = true;
    media.style.setProperty('--camera-fill-bleed', `${fillBleed}px`);
  }

  function paintHand() {
    if (!draw || !width || !height) return;
    const box = !video && landmarks && picture ? focusHand(landmarks, picture, width, height, handSize) : picture;
    media.classList.toggle('tracking-hand', Boolean(landmarks && box));
    draw(landmarks, box, width, height, stroke);
  }

  function layout() {
    picture = width && height && sourceWidth && sourceHeight ? contain(width, height, sourceWidth, sourceHeight) : null;
    if (video) {
      media.style.setProperty('--camera-image-width', picture ? `${picture.width}px` : '100%');
      media.style.setProperty('--camera-image-height', picture ? `${picture.height}px` : '100%');
    }
    if (fill && (!picture || picture.x < .5 && picture.y < .5)) fill.hidden = true;
    lastFill = -Infinity;
    paintHand();
  }

  function setSource(nextWidth, nextHeight) {
    if (sourceWidth === nextWidth && sourceHeight === nextHeight) return;
    sourceWidth = nextWidth;
    sourceHeight = nextHeight;
    layout();
  }

  const observer = new ResizeObserver(([{ contentRect }]) => {
    ({ width, height } = contentRect);
    if (overlay) stroke = parseFloat(getComputedStyle(overlay).fontSize);
    if (!video) handSize = 7 * parseFloat(getComputedStyle(document.documentElement).fontSize);
    layout();
  });
  observer.observe(media);

  return {
    video,
    mirror(value) { media.classList.toggle('mirrored', value); },
    showFrame(source, now) {
      if (photo) {
        const showPhoto = Boolean(source && source !== video);
        if (photo.hidden === showPhoto) photo.hidden = !showPhoto;
        if (showPhoto) {
          if (photo.width !== source.width) photo.width = source.width;
          if (photo.height !== source.height) photo.height = source.height;
          photoContext ??= photo.getContext('2d', { alpha: false });
          photoContext.drawImage(source, 0, 0);
        }
      }
      if (!source) {
        setSource(0, 0);
        return;
      }
      setSource(source === video ? video.videoWidth : source.width, source === video ? video.videoHeight : source.height);
      if (!picture || (picture.x < .5 && picture.y < .5) || now - lastFill < fillInterval) return;
      lastFill = now;
      fillContext ??= fill.getContext('2d', { alpha: false });
      if (!fillContext) return;
      try { mirrorFill(fillContext, source, picture, width, height); }
      catch (error) {
        if (error.name !== 'InvalidStateError') console.warn(msg.camera.mirrorFailed, error);
        return;
      }
      if (fill.hidden) fill.hidden = false;
    },
    drawHand(points, frameWidth, frameHeight) {
      landmarks = points;
      if (points) setSource(frameWidth, frameHeight);
      paintHand();
    },
    clear() {
      landmarks = null;
      if (photo) photo.hidden = true;
      setSource(0, 0);
      paintHand();
    },
    dispose() { observer.disconnect(); },
  };
}
