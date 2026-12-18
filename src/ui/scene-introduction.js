import { msg } from '../locales/index.js';
import { motion } from './lite-motion.js';
import { icon } from './lite-icons.js';
import { updateIntroduction } from './scene-controls.js';
import { mobileWorkspace } from './mobile-layout.js';

// Keep a single copy of the introduction as the workspace changes layout.
export function createSceneIntroduction({ leftPanels, rightPanels, narrow, animateLayout, setMask }) {
  let intro, host, article, toggle, text;
  const observer = new ResizeObserver(measure);
  let maskFrame = 0;

  // Position changes don't trigger ResizeObserver. Track the rendered box only
  // while the title is sliding, including reversals partway through the move.
  function trackPosition() {
    maskFrame = 0;
    if (!intro || narrow() || intro.classList.contains('expanded')) return;
    // Queue the next measurement before setMask requests the render frame.
    if (intro.getAnimations().some(a => a.transitionProperty === 'left' || a.transitionProperty === 'top')) {
      maskFrame = requestAnimationFrame(trackPosition);
    }
    const { left, top } = intro.getBoundingClientRect();
    setMask({
      left, top, width: text.offsetWidth + 2 * article.offsetLeft,
      height: article.offsetTop + Math.min(parseFloat(getComputedStyle(article).maxHeight), text.offsetHeight),
    }, motion.reduced() ? 0 : motion.panel.duration);
  }

  function setExpanded(expanded) {
    intro.classList.toggle('expanded', expanded);
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.innerHTML = `${expanded ? msg.ui.collapse : msg.ui.expand} ${icon(expanded ? 'up' : 'down', 14)}`;
    article.scrollTop = 0;
  }

  function measure() {
    if (!intro) return;
    if (!narrow()) {
      const width = rightPanels.offsetLeft - leftPanels.offsetLeft - leftPanels.offsetWidth;
      if (intro.style.getPropertyValue('--scene-space') !== width + 'px') {
        intro.style.setProperty('--scene-space', width + 'px');
      }
    }
    if (!text.clientWidth || intro.classList.contains('expanded')) return;
    const limit = parseFloat(getComputedStyle(article).maxHeight);
    const clipped = text.getBoundingClientRect().height > limit + 1;
    intro.classList.toggle('is-collapsible', clipped);
    toggle.hidden = !clipped;
    if (!narrow() && !maskFrame) trackPosition();
  }

  // Measure both natural sizes. The body keeps its target line breaks while
  // the outer frame changes size, so lines don't shuffle on every frame.
  let animations = [];
  function cancelMotion() {
    for (const animation of animations) animation.cancel();
    animations = [];
  }

  function toggleIntro() {
    const expand = !intro.classList.contains('expanded');
    const update = () => {
      setExpanded(expand);
      if (expand && !narrow()) setMask(null, motion.reduced() ? 0 : motion.panel.duration);
      measure();
    };
    if (narrow()) return animateLayout([host, article], update);
    if (motion.reduced()) return update();

    const before = intro.getBoundingClientRect();
    const buttonLeft = toggle.getBoundingClientRect().left;
    cancelMotion();
    update();
    const after = intro.getBoundingClientRect();
    const frame = intro.animate([before, after].map(rect => ({ width: rect.width + 'px', height: rect.height + 'px' })), motion.layout);
    const shift = buttonLeft - toggle.getBoundingClientRect().left;
    animations = [
      frame,
      toggle.animate([{ translate: shift + 'px 0' }, { translate: '0 0' }], motion.layout),
      article.animate([{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }],
        { ...motion.panel, delay: 65, fill: 'backwards' }),
    ];
  }

  function place() {
    if (!intro) return;
    cancelMotion();
    const focused = toggle === document.activeElement;
    if (narrow()) {
      host.prepend(intro);
      setMask(null);
    } else leftPanels.parentElement.prepend(intro);
    setExpanded(false);
    measure();
    if (focused) toggle.focus({ preventScroll: true });
  }

  function clear() {
    cancelMotion();
    observer.disconnect();
    cancelAnimationFrame(maskFrame);
    maskFrame = 0;
    setMask(null);
    intro?.remove();
    intro = host = article = toggle = text = null;
  }

  function mount() {
    intro = rightPanels.querySelector('.scene-introduction');
    if (!intro) return;
    host = intro.parentElement;
    article = intro.querySelector('article');
    text = article.querySelector('.description-text');
    updateIntroduction(article);
    toggle = intro.querySelector('.expand-intro');
    toggle.onclick = toggleIntro;
    intro.ontransitionrun = event => {
      if (event.target === intro && !maskFrame && ['left', 'top'].includes(event.propertyName)) trackPosition();
    };
    intro.onkeydown = event => {
      if (event.key === 'Escape' && intro.classList.contains('expanded')) {
        toggle.click();
        toggle.focus({ preventScroll: true });
      }
    };
    place();
    observer.observe(text);
    observer.observe(intro.querySelector('h1'));
    observer.observe(intro.querySelector('.breadcrumb'));
    observer.observe(intro.querySelector('.feature-support'));
    observer.observe(leftPanels.parentElement);
    observer.observe(leftPanels);
    observer.observe(rightPanels);
  }

  mobileWorkspace.addEventListener('change', place);
  return { mount, clear };
}
