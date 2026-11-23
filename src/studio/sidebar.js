import { updateScrollEdges } from '../ui.js';

const studioMotion = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;
const enterTiming = { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' };

export function enterStudioPanel(nodes) {
  if (studioMotion()) for (const node of nodes) node.animate([{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }], enterTiming);
}

export async function revealStudioPanel(detail, isCurrent) {
  await Promise.allSettled(detail.getAnimations().map((animation) => animation.finished));
  if (isCurrent()) detail.scrollIntoView({ block: 'nearest', behavior: studioMotion() ? 'smooth' : 'instant' });
}

export function observeStudioSidebar({ detail, interaction, library }) {
  const sidebar = detail.parentElement, list = library.querySelector('.studio-actions');
  const updateLibraryMask = () => updateScrollEdges(list);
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
  function retainBottom(enabled) {
    const previousHeight = library.offsetHeight;
    const pinned = enabled && !detail.hidden && Math.abs(detail.getBoundingClientRect().bottom - sidebar.getBoundingClientRect().bottom) < 2;
    return () => { if (pinned) sidebar.scrollTop += library.offsetHeight - previousHeight; };
  }
  list.addEventListener('scroll', updateLibraryMask, { passive: true });
  sidebar.addEventListener('scroll', updateComposerOverlap, { passive: true });
  let detailWidth;
  const observer = new ResizeObserver(() => {
    const width = detail.clientWidth;
    if (width !== detailWidth) { detailWidth = width; resizeComposer(); }
    else updateComposerOverlap();
    updateLibraryMask();
    const history = detail.querySelector('.studio-history');
    if (history) updateScrollEdges(history);
  });
  for (const panel of [sidebar, interaction, library, detail]) observer.observe(panel);
  return { resizeComposer, updateLibraryMask, retainBottom, dispose() {
    observer.disconnect();
    list.removeEventListener('scroll', updateLibraryMask);
    sidebar.removeEventListener('scroll', updateComposerOverlap);
  } };
}
