import { motion } from '../ui/lite-motion.js';

const active = new Set();
function play(node, frames, options = motion.layout) {
  const animation = node.animate(frames, options);
  active.add(animation);
  animation.onfinish = () => active.delete(animation);
  return animation;
}

// A full-size projection contains the whole flight path. Crop it to the scene
// card while keeping the camera target and the robot's aspect ratio stable.
export function transition({ scene, panels, stage, catalog }, update, animate) {
  for (const animation of active) animation.cancel();
  active.clear();
  if (!animate || motion.reduced()) { update(); return; }
  const entering = !document.body.classList.contains('is-create');
  const before = panels.getBoundingClientRect();
  function projection() {
    const rect = scene.getBoundingClientRect();
    const { view, zoom } = stage.camera;
    return { rect, x: rect.x + rect.width / 2 - (view?.enabled ? view.offsetX : 0),
      y: rect.y + rect.height / 2 - (view?.enabled ? view.offsetY : 0), scale: rect.height * zoom };
  }
  const start = projection();
  let image;
  if (entering) {
    const canvas = scene.querySelector('canvas');
    image = document.createElement('canvas');
    image.width = canvas.width;
    image.height = canvas.height;
    stage.renderFrame();
    image.getContext('2d').drawImage(canvas, 0, 0);
    image.className = 'cr-flight';
    scene.after(image);
  }
  update();
  const end = projection();
  const large = entering ? start : end, small = entering ? end : start;
  const scale = small.scale / large.scale;
  const x = small.x - large.x * scale, y = small.y - large.y * scale;
  const { left, top, right, bottom } = small.rect;
  const inset = [(top - y) / scale, innerWidth - (right - x) / scale, innerHeight - (bottom - y) / scale, (left - x) / scale];
  const card = {
    transform: `translate(${x}px,${y}px) scale(${scale})`, transformOrigin: '0 0',
    clipPath: 'inset(' + inset.map(n => Math.max(0, n) + 'px').join(' ') + ' round 20px)',
  };
  const full = { transform: 'none', transformOrigin: '0 0', clipPath: 'inset(0px round 0px)' };
  if (entering) {
    const flight = play(image, [full, { ...card, offset: .88, opacity: 1 }, { ...card, opacity: 0 }]);
    flight.finished.catch(() => {}).finally(() => image.remove());
    play(scene, [{ opacity: 0 }, { opacity: 0, offset: .82 }, { opacity: 1 }]);
  } else play(scene, [card, full]);
  const after = panels.getBoundingClientRect();
  const travel = before.left - after.left;
  play(panels, [{ transform: `translate(${travel}px, ${before.top - after.top}px)`, opacity: .65 }, { transform: 'none', opacity: 1 }]);
  const pop = (node, offset) => play(node, [{ transform: offset, opacity: 0 }, { transform: 'none', opacity: 1 }]);
  if (entering) {
    const offset = `translateX(${Math.max(0, travel)}px)`;
    pop(document.querySelector('.cr-chat'), offset);
    pop(document.querySelector('.cr-tree'), offset);
    const env = document.querySelector('.create-environment');
    const bottom = 'translateY(' + (env.offsetHeight + 24) + 'px)';
    play(env, [{ transform: bottom, opacity: 0 }, { transform: bottom, offset: .38, opacity: 0 }, { transform: 'none', opacity: 1 }]);
    for (const grip of document.querySelectorAll('.cr-host > .sidebar-resize')) {
      play(grip, [{ opacity: 0 }, { opacity: 0, offset: .9 }, { opacity: 1 }]);
    }
    pop(document.querySelector('.cr-title'), 'translateY(-12px)');
  } else pop(catalog, 'translateX(-48px)');
}
