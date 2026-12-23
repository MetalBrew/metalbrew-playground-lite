import { msg } from '../locales/index.js';
import logo from './brand-logo.svg?raw';

export function createWordmark(exploreURL) {
  const wordmark = document.createElement(exploreURL ? 'a' : 'span');
  wordmark.className = 'brand-wordmark';
  if (exploreURL) {
    wordmark.href = exploreURL;
    wordmark.dataset.exploreLink = '';
    wordmark.setAttribute('aria-label', msg.brand.explore);
  }
  wordmark.innerHTML = `<span class="brand-logo" role="img" aria-label="MetalBrew">${logo}<span class="brand-name"></span></span><span class="brand-playground">Playground</span><span class="lite">Lite</span>`;
  return wordmark;
}
