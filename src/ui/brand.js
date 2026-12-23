import { blurLayers } from './list.js';
import { msg } from '../locales/index.js';
import { openSettings } from './settings.js';
import Setting from '@icon-park/svg/es/icons/Setting';
import { glyph } from './lite-icons.js';
import { createWordmark } from './wordmark.js';

export function createHeaderBackdrop(className) {
  const headerBackdrop = document.createElement('div');
  headerBackdrop.className = 'header-backdrop ' + className;
  headerBackdrop.setAttribute('aria-hidden', 'true');
  headerBackdrop.innerHTML = blurLayers;
  return headerBackdrop;
}

export function createBrand(exploreURL) {
  const header = document.createElement('header');
  header.className = 'brand';
  const settings = document.createElement('button');
  settings.type = 'button';
  settings.className = 'display-toggle settings-trigger';
  settings.dataset.languageGroup = 'settings';
  settings.title = msg.settings.title;
  settings.setAttribute('aria-label', settings.title);
  settings.setAttribute('aria-haspopup', 'dialog');
  settings.innerHTML = glyph(Setting, 20);
  settings.onclick = () => openSettings();
  header.append(createWordmark(exploreURL), settings);
  return header;
}
