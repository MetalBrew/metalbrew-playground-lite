import { motion } from '../ui/lite-motion.js';

// Keep the live canvases attached while their grid cells change.
export function rearrange(groups, change, lifted) {
  if (motion.reduced()) return change();
  const images = groups
    .flatMap(({ grid }) => [...grid.querySelectorAll('.camera-image')])
    .filter((image) => image.parentElement !== lifted);
  const before = images.map((image) => image.getBoundingClientRect());
  change();
  for (const image of images) image.getAnimations().forEach((animation) => animation.cancel());
  const after = images.map((image) => image.getBoundingClientRect());
  images.forEach((image, i) => {
    const a = before[i],
      b = after[i];
    if (!b.width || !b.height || !a.width) return;
    if (a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height) return;
    const transform = `translate(${a.x - b.x}px,${a.y - b.y}px) scale(${a.width / b.width},${a.height / b.height})`;
    image.animate([{ transform }, { transform: 'none' }], motion.panel);
  });
}

export function leave(panel, area) {
  if (motion.reduced() || area.hidden) return;
  const image = panel.querySelector('.camera-image');
  const { x, y, width, height } = image.getBoundingClientRect();
  const ghost = document.createElement('div');
  ghost.className = 'camera-exit';
  Object.assign(ghost.style, {
    left: x + 'px',
    top: y + 'px',
    width: width + 'px',
    height: height + 'px',
    zIndex: panel.closest('.camera-group').style.zIndex,
  });
  ghost.append(image);
  area.append(ghost);
  ghost
    .animate(
      [
        { opacity: 1, scale: 1 },
        { opacity: 0, scale: 0.87, translate: '0 8px' },
      ],
      motion.loadingExit,
    )
    .finished.then(() => ghost.remove());
}

export function zoom(group, from) {
  if (motion.reduced()) return;
  group.zoom?.cancel();
  const { x, y, width, height } = group;
  const transform = `translate(${from.x - x}px,${from.y - y}px) scale(${from.width / width},${from.height / height})`;
  group.zoom = group.node.animate([{ transform }, { transform: 'none' }], motion.loadingExit);
}
