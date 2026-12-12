import { msg } from '../language.js';
import './style.css';
import { Marked } from 'marked';
import Check from '@icon-park/svg/es/icons/CheckOne';
import Loading from '@icon-park/svg/es/icons/Loading';
import Caution from '@icon-park/svg/es/icons/Caution';
import Send from '@icon-park/svg/es/icons/ArrowUp';
import Square from '@icon-park/svg/es/icons/Square';
import { sceneIntroduction } from '../ui.js';
import { featureTags } from '../scene-features.js';
import { glyph } from '../lite-icons.js';
import { icon } from '../runtime.js';

export { glyph };
import { catalog, sceneCategory, sceneEntry, sceneNumber } from '../scenes/index.js';

export const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const markdown = new Marked({ renderer: { html: (token) => escape(token.text) } });
export const button = (action, label, symbol, className = '', disabled = false) => `<button type="button" data-studio="${action}" class="${className}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${symbol ? glyph(symbol) : ''}<span>${label}</span></button>`;
export const apiIndicator = (label) => `<span class="studio-api-indicator" role="status"><span data-api-icon></span><span data-api-label>${escape(label)}</span></span>`;

export function updateApiIndicator(indicator, state, label) {
  const symbols = { loading: Loading, success: Check, error: Caution };
  if (indicator.dataset.state !== state) {
    indicator.dataset.state = state;
    indicator.querySelector('[data-api-icon]').innerHTML = symbols[state] ? glyph(symbols[state], 18) : '';
  }
  const text = indicator.querySelector('[data-api-label]');
  if (text.textContent !== label) text.textContent = label;
}
export const heading = (title, actions = '') => `<header class="studio-heading"><h2>${escape(title)}</h2><div class="studio-heading-actions">${actions}</div></header>`;
export const pageHeading = (title, backLabel = msg.studio.back) => `<header class="studio-heading studio-page-heading"><button type="button" data-studio="back" class="studio-back" aria-label="${escape(backLabel)}" title="${escape(backLabel)}">${icon('back', 22)}</button><h2>${escape(title)}</h2></header>`;
export const sendButton = (busy, sendLabel = msg.studio.send, stopLabel = msg.studio.stop) => busy ? button('stop', stopLabel, Square, 'studio-send studio-stop danger-action') : `<button type="submit" class="studio-send primary" title="${sendLabel}" aria-label="${sendLabel}">${glyph(Send, 23)}</button>`;
export const composer = (input, submit, controls = '') => `<form class="studio-composer"><div class="studio-compose-surface">${controls}<div class="studio-compose-row">${input}${submit}</div></div></form>`;

export function mountStudioPanels({ interaction, detail }, id, intro) {
  const entry = sceneEntry(id), category = catalog[sceneCategory(id)];
  interaction.classList.add('studio-intro'); detail.classList.add('studio-window');
  interaction.innerHTML = `<div class="breadcrumb">${category.title} <span>›</span> ${sceneNumber(entry)} ${entry.title}</div>${sceneIntroduction(markdown.parse(intro), 'studio-introduction')}${featureTags(entry)}`;
}

export function insertStudioLibrary(interaction, title, items, actions = '') {
  const library = document.createElement('section'); library.className = 'glass panel studio-library';
  library.setAttribute('aria-label', title);
  library.innerHTML = `<div class="studio-library-heading"><h2>${escape(title)}</h2>${actions}</div>${items}`;
  interaction.after(library);
  return library;
}
