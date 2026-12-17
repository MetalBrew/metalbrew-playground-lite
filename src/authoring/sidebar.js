import { motion } from '../ui/lite-motion.js';
import { observeScrollEdges } from '../ui/list.js';

export function enterStudioPanel(nodes) {
  if (!motion.reduced()) for (const node of nodes) node.animate([{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }], motion.panel);
}

export async function revealStudioPanel(detail, isCurrent) {
  const enteringMobile = document.body.matches('.mobile-workspace:is(.is-loading, .is-switching)');
  await Promise.allSettled(detail.getAnimations().map((animation) => animation.finished));
  if (isCurrent() && !enteringMobile && !detail.parentElement.classList.contains('is-bottom-anchored')) detail.scrollIntoView({ block: 'nearest', behavior: motion.reduced() ? 'instant' : 'smooth' });
}

export function observeStudioSidebar({ detail, interaction, library }) {
  const sidebar = detail.parentElement, list = library.querySelector('.studio-actions');
  const disposeMask = observeScrollEdges(list);
  function updateComposerOverlap() {
    const composer = detail.querySelector('.studio-composer');
    if (!composer) return;
    const chat = composer.parentElement;
    const overlap = `${Math.max(0, chat.getBoundingClientRect().bottom - composer.getBoundingClientRect().bottom)}px`;
    if (chat.style.getPropertyValue('--studio-composer-overlap') !== overlap) chat.style.setProperty('--studio-composer-overlap', overlap);
  }
  function resizeComposer() {
    const composer = detail.querySelector('.studio-composer'), input = composer?.querySelector('textarea');
    if (!input) return;
    input.style.height = 'auto'; input.style.height = `${input.scrollHeight}px`;
    composer.parentElement.style.setProperty('--studio-composer-height', `${composer.offsetHeight}px`);
    updateComposerOverlap();
  }
  sidebar.addEventListener('scroll', updateComposerOverlap, { passive: true });
  let detailWidth;
  const observer = new ResizeObserver(() => {
    const width = detail.clientWidth;
    if (width !== detailWidth) { detailWidth = width; resizeComposer(); }
    else updateComposerOverlap();
  });
  for (const panel of [sidebar, interaction, library, detail]) observer.observe(panel);
  return { resizeComposer, dispose() {
    observer.disconnect();
    disposeMask();
    sidebar.removeEventListener('scroll', updateComposerOverlap);
  } };
}
