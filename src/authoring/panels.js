import { locale, msg } from '../locales/index.js';
import './style.css';
import { Marked } from 'marked';
import Check from '@icon-park/svg/es/icons/CheckOne';
import Loading from '@icon-park/svg/es/icons/Loading';
import Caution from '@icon-park/svg/es/icons/Caution';
import Plus from '@icon-park/svg/es/icons/Plus';
import Close from '@icon-park/svg/es/icons/Close';
import Send from '@icon-park/svg/es/icons/ArrowUp';
import Square from '@icon-park/svg/es/icons/Square';
import { sceneBreadcrumb, sceneIntroduction } from '../ui/scene-controls.js';
import { featureTags } from '../scenes/features.js';
import { glyph, icon } from '../ui/lite-icons.js';

import { sceneEntry } from '../scenes/index.js';

export const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const markdown = new Marked({ renderer: { html: (token) => escape(token.text) } });
export const button = (action, label, symbol, className = '', disabled = false) => `<button type="button" data-studio="${action}" class="${className}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${symbol ? glyph(symbol) : ''}<span>${label}</span></button>`;
export const apiIndicator = (label) => `<span class="studio-api-indicator" role="status"><span data-api-icon></span><span data-api-label>${escape(label)}</span></span>`;

export function bindApiIndicator(root) {
  const indicator = root.querySelector('.studio-api-indicator');
  const icon = indicator.querySelector('[data-api-icon]'), text = indicator.querySelector('[data-api-label]');
  const symbols = { loading: Loading, success: Check, error: Caution };
  return (state, label) => {
    if (indicator.dataset.state !== state) {
      indicator.dataset.state = state;
      icon.innerHTML = symbols[state] ? glyph(symbols[state], 18) : '';
    }
    if (text.textContent !== label) text.textContent = label;
  };
}
export const heading = (title, actions = '') => `<header class="studio-heading"><h2>${escape(title)}</h2><div class="studio-heading-actions">${actions}</div></header>`;
export const pageHeading = (title, backLabel = msg.studio.back) => `<header class="studio-heading studio-page-heading"><button type="button" data-studio="back" class="studio-back" aria-label="${escape(backLabel)}" title="${escape(backLabel)}">${icon('back', 22)}</button><h2>${escape(title)}</h2></header>`;
export const sendButton = (busy, sendLabel = msg.studio.send, stopLabel = msg.studio.stop) => busy ? button('stop', stopLabel, Square, 'studio-send studio-stop danger-action') : `<button type="submit" class="studio-send primary" title="${sendLabel}" aria-label="${sendLabel}">${glyph(Send, 23)}</button>`;
export const composer = (input, submit, controls = '') => `<form class="studio-composer"><div class="studio-compose-surface">${controls}<div class="studio-compose-row">${input}${submit}</div></div></form>`;

export function attachmentComposer({ attach, placeholder, label = placeholder, draft = '', accept = '', busy = false }) {
  const controls = `<input type="file" class="studio-media" multiple accept="${accept}" hidden><div class="studio-attachments"></div>`;
  const input = `${button('attach', attach, Plus, 'studio-icon')}<textarea rows="1" aria-label="${escape(label)}" placeholder="${escape(placeholder)}">${escape(draft)}</textarea>`;
  return composer(input, sendButton(busy), controls);
}

export function renderAttachments(form, attachments, busy) {
  form.querySelector('[data-studio="attach"]').disabled = busy;
  const strip = form.querySelector('.studio-attachments');
  strip.replaceChildren();
  for (const { file, id } of attachments) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.removeMedia = id;
    remove.disabled = busy;
    remove.title = msg.common.delete(file.name);
    remove.setAttribute('aria-label', remove.title);
    remove.innerHTML = `<span translate="no">${escape(file.name)}</span>${glyph(Close, 14)}`;
    strip.append(remove);
  }
}

let introductions;
window.addEventListener('languagechange', () => {
  const article = document.getElementById('studio-introduction');
  if (article) article.innerHTML = markdown.parse(introductions[locale]);
});

export function mountStudioPanels({ interaction, detail }, id, intro) {
  introductions = intro;
  const entry = sceneEntry(id);
  interaction.classList.add('studio-intro'); detail.classList.add('studio-window');
  interaction.innerHTML = sceneBreadcrumb(entry) + sceneIntroduction(markdown.parse(intro[locale]), 'studio-introduction') + featureTags(entry);
}

export function insertStudioLibrary(interaction, title, items, actions = '') {
  const library = document.createElement('section'); library.className = 'glass panel studio-library';
  library.setAttribute('aria-label', title);
  library.innerHTML = `<div class="studio-library-heading"><h2>${escape(title)}</h2>${actions}</div>${items}`;
  interaction.after(library);
  return library;
}
