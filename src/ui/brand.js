import { msg } from '../locales/index.js';
import { openSettings } from './settings.js';
import Setting from '@icon-park/svg/es/icons/Setting';
import { glyph } from './lite-icons.js';
import logo from './brand-logo.svg?raw';

export function createHeaderBackdrop(className) {
  const headerBackdrop = document.createElement('div');
  headerBackdrop.className = 'header-backdrop ' + className;
  headerBackdrop.setAttribute('aria-hidden', 'true');
  headerBackdrop.innerHTML = '<span></span><span></span><span></span>';
  return headerBackdrop;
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
  const settings = document.createElement('button');
  settings.type = 'button';
  settings.className = 'display-toggle settings-trigger';
  settings.dataset.languageGroup = 'settings';
  settings.title = msg.settings.title;
  settings.setAttribute('aria-label', settings.title);
  settings.setAttribute('aria-haspopup', 'dialog');
  settings.innerHTML = glyph(Setting, 20);
  settings.onclick = () => openSettings();
  header.append(wordmark, settings);
  return header;
}
