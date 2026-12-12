import { createThemeToggle } from './theme.js';
import logo from './brand-logo.svg?raw';

export function createBrand(exploreURL) {
  const header = document.createElement('header');
  header.className = 'brand';
  const wordmark = document.createElement(exploreURL ? 'a' : 'span');
  wordmark.className = 'brand-wordmark';
  if (exploreURL) {
    wordmark.href = exploreURL;
    wordmark.dataset.exploreLink = '';
    wordmark.setAttribute('aria-label', 'MetalBrew Playground Lite · 探索');
  }
  wordmark.innerHTML = `<span class="brand-logo" role="img" aria-label="MetalBrew">${logo}<span class="brand-name"></span></span><span class="brand-playground">Playground</span><span class="lite">Lite</span>`;
  header.append(wordmark);
  createThemeToggle(header);
  return header;
}
