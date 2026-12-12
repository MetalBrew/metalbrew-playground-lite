import { msg } from './language.js';
import { createDisplayControls } from './theme.js';
import Github from '@icon-park/svg/es/icons/Github';
import LinkOut from '@icon-park/svg/es/icons/LinkOut';
import { glyph } from './lite-icons.js';
import logo from './brand-logo.svg?raw';

function addRepositories(header) {
  const button = document.createElement('button'), menu = document.createElement('nav');
  button.type = 'button';
  button.className = 'display-toggle repository-toggle';
  button.title = msg.brand.repositories;
  button.setAttribute('aria-label', button.title);
  button.innerHTML = glyph(Github, 19);
  menu.className = 'repository-menu';
  menu.popover = 'auto';
  menu.setAttribute('aria-label', button.title);
  button.popoverTargetElement = menu;
  for (const [name, repo] of [['MetalBrew OS', 'metalbrew_os_beta'], ['Playground Lite', 'metalbrew-playground-lite']]) {
    const link = document.createElement('a');
    link.href = `https://github.com/MetalBrew/${repo}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.innerHTML = name + glyph(LinkOut, 15);
    menu.append(link);
  }
  menu.addEventListener('click', () => menu.hidePopover());
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    const rect = button.getBoundingClientRect();
    menu.style.top = `${rect.bottom + 6}px`;
    menu.style.right = `${Math.max(12, innerWidth - rect.right)}px`;
  });
  header.append(button, menu);
}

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
  addRepositories(header);
  return header;
}
