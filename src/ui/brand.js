import { msg } from '../locales/index.js';
import { createDisplayControls } from './theme.js';
import Github from '@icon-park/svg/es/icons/Github';
import { glyph } from './lite-icons.js';
import logo from './brand-logo.svg?raw';

export function createBrand(exploreURL) {
  const header = document.createElement('header');
  header.className = 'brand';
  const wordmark = document.createElement(exploreURL ? 'a' : 'span');
  wordmark.className = 'brand-wordmark';
  if (exploreURL) {
    wordmark.href = exploreURL;
    wordmark.dataset.exploreLink = '';
    wordmark.setAttribute('aria-label', msg.brand.explore);
  }
  wordmark.innerHTML = `<span class="brand-logo" role="img" aria-label="MetalBrew">${logo}<span class="brand-name"></span></span><span class="brand-playground">Playground</span><span class="lite">Lite</span>`;
  header.append(wordmark);
  createDisplayControls(header);
  const repository = document.createElement('a');
  repository.className = 'display-toggle repository-link';
  repository.href = 'https://github.com/MetalBrew/metalbrew-playground-lite';
  repository.target = '_blank';
  repository.rel = 'noopener noreferrer';
  repository.title = msg.brand.repository;
  repository.setAttribute('aria-label', repository.title);
  repository.innerHTML = glyph(Github, 19);
  header.append(repository);
  return header;
}
