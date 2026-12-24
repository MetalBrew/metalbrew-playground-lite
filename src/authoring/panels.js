import { locale, msg } from '../locales/index.js';
import './style.css';
import { renderHome } from '../ui/home.js';
import Check from '@icon-park/svg/es/icons/CheckOne';
import Loading from '@icon-park/svg/es/icons/Loading';
import Caution from '@icon-park/svg/es/icons/Caution';
import Plus from '@icon-park/svg/es/icons/Plus';
import Close from '@icon-park/svg/es/icons/Close';
import Send from '@icon-park/svg/es/icons/ArrowUp';
import Square from '@icon-park/svg/es/icons/Square';
import { glyph } from '../ui/lite-icons.js';

import { sceneEntry } from '../scenes/index.js';

export const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const button = (action, label, symbol, className = '', disabled = false) =>
  `<button type="button" data-studio="${action}" class="${className}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${symbol ? glyph(symbol) : ''}<span>${label}</span></button>`;
export const apiIndicator = (label) =>
  `<span class="studio-api-indicator" role="status"><span data-api-icon></span><span data-api-label>${escape(label)}</span></span>`;

export function bindApiIndicator(root) {
  const indicator = root.querySelector('.studio-api-indicator');
  const icon = indicator.querySelector('[data-api-icon]'),
    text = indicator.querySelector('[data-api-label]');
  const symbols = { loading: Loading, success: Check, error: Caution };
  return (state, label) => {
    if (indicator.dataset.state !== state) {
      indicator.dataset.state = state;
      icon.innerHTML = symbols[state] ? glyph(symbols[state], 18) : '';
    }
    if (text.textContent !== label) text.textContent = label;
  };
}
export const sendButton = (busy, sendLabel = msg.studio.send, stopLabel = msg.studio.stop) =>
  busy
    ? button('stop', stopLabel, Square, 'studio-send studio-stop danger-action')
    : `<button type="submit" class="studio-send primary" title="${sendLabel}" aria-label="${sendLabel}">${glyph(Send, 23)}</button>`;
export const composer = (input, submit, controls = '') =>
  `<form class="studio-composer"><div class="studio-compose-surface">${controls}<div class="studio-compose-row">${input}${submit}</div></div></form>`;

export function attachmentComposer({ attach }) {
  const controls = `<input type="file" class="studio-media" multiple hidden><div class="studio-attachments"></div>`;
  const input = `${button('attach', attach, Plus, 'studio-icon')}<div class="agent-field" data-empty="true"></div>`;
  return composer(input, sendButton(false), controls);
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

let studioHome;
window.addEventListener('languagechange', () => {
  const home = document.querySelector('.studio-intro > #example-page');
  if (home) renderHome(home, studioHome.entry, studioHome.intro[locale]);
});

export function mountStudioPanels({ interaction }, id, intro) {
  const entry = sceneEntry(id);
  studioHome = { entry, intro };
  interaction.classList.add('studio-intro');
  const home = document.createElement('div');
  home.id = 'example-page';
  interaction.replaceChildren(home);
  renderHome(home, entry, intro[locale]);
}

export function insertStudioLibrary(interaction, title, items, actions = '') {
  const library = document.createElement('section');
  library.className = 'glass panel studio-library';
  library.setAttribute('aria-label', title);
  library.innerHTML = `<header><div class="studio-library-heading"><h2>${escape(title)}</h2>${actions}</div></header>${items}`;
  interaction.after(library);
  return library;
}
