import './style.css';
import { Marked } from 'marked';
import Check from '@icon-park/svg/es/icons/CheckOne';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Back from '@icon-park/svg/es/icons/ArrowLeft';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Send from '@icon-park/svg/es/icons/ArrowUp';
import Square from '@icon-park/svg/es/icons/Square';
import { sceneIntroduction } from '../ui.js';
import { featureTags } from '../scene-features.js';
import { catalog, sceneCategory, sceneEntry } from '../scenes/index.js';

export const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const markdown = new Marked({ renderer: { html: (token) => escape(token.text) } });
export const glyph = (symbol, size = 17) => `<span class="icon" aria-hidden="true">${symbol({ theme: symbol === Play ? 'filled' : 'outline', size, fill: 'currentColor', strokeWidth: 3 }).replace(/<\?xml[^>]*>/g, '')}</span>`;
export const button = (action, label, symbol, className = '', disabled = false) => `<button type="button" data-studio="${action}" class="${className}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${symbol ? glyph(symbol) : ''}<span>${label}</span></button>`;
export const apiIndicator = ({ loading, verified, label }) => `<span class="studio-api-indicator${verified ? ' success' : ''}${loading ? ' is-loading' : ''}" title="${escape(label)}" aria-label="${escape(label)}" role="status">${glyph(loading ? Refresh : Check, 20)}</span>`;
export const heading = (title, actions = '') => `<header class="studio-heading"><h2>${escape(title)}</h2><div class="studio-heading-actions">${actions}</div></header>`;
export const pageHeading = (title, backLabel = '返回创作') => `<header class="studio-heading studio-page-heading">${button('back', backLabel, Back, 'studio-back studio-icon')}<h2>${escape(title)}</h2></header>`;
export const sendButton = (busy, sendLabel = '发送描述', stopLabel = '停止生成') => busy ? button('stop', stopLabel, Square, 'studio-send studio-stop') : `<button type="submit" class="studio-send" title="${sendLabel}" aria-label="${sendLabel}">${glyph(Send, 23)}</button>`;
export const composer = (input, submit, controls = '') => `<form class="studio-composer"><div class="studio-compose-surface">${controls}<div class="studio-compose-row">${input}${submit}</div></div></form>`;

export function mountStudioPanels({ interaction, detail }, id, intro) {
  const entry = sceneEntry(id), category = catalog[sceneCategory(id)];
  interaction.classList.add('studio-intro'); detail.classList.add('studio-window');
  interaction.innerHTML = `<div class="breadcrumb">${category.title} <span>›</span> ${id.slice(1, 3)} ${entry.title}</div>${sceneIntroduction(markdown.parse(intro), 'studio-introduction')}${featureTags(entry)}`;
}

export function insertStudioLibrary(interaction, title, items, actions = '') {
  const library = document.createElement('section'); library.className = 'glass panel studio-library';
  library.setAttribute('aria-label', title);
  library.innerHTML = `<div class="studio-library-heading"><h2>${escape(title)}</h2>${actions}</div>${items}`;
  interaction.after(library);
  return library;
}
