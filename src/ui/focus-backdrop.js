import './focus-backdrop.css';

export function createFocusBackdrop() {
  const backdrop = document.createElement('div');
  backdrop.className = 'focus-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.innerHTML = `<div class="focus-backdrop-blur"></div>
    <div class="focus-backdrop-blur focus-backdrop-blur-middle"></div>
    <div class="focus-backdrop-blur focus-backdrop-blur-center"></div>
    <div class="focus-backdrop-shade"></div>`;
  return backdrop;
}

export function renderFocusBackdrop(backdrop, { centerX, centerY, width, height, appearance }, viewportWidth, viewportHeight) {
  backdrop.style.setProperty('--focus-center-x', `${centerX}px`);
  backdrop.style.setProperty('--focus-center-y', `${centerY}px`);
  backdrop.style.setProperty('--focus-halo-x', `${width / 2 + viewportWidth * .54}px`);
  backdrop.style.setProperty('--focus-halo-y', `${height / 2 + viewportHeight * .62}px`);
  backdrop.style.setProperty('--focus-appearance', appearance);
}
