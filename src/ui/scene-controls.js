import { msg } from '../locales/index.js';
import { icon } from './lite-icons.js';
import { catalog, sceneCategory } from '../scenes/index.js';

export const button = (action, text, cls = '', extra = '') => `<button type="button" data-action="${action}" class="${cls}" ${extra}>${text}</button>`;
export const resetSceneButton = () => button('reset', msg.ui.reset(icon('refresh', 23)), 'primary reset-scene');
export const sceneBreadcrumb = (entry, title = entry.title) => `<div class="breadcrumb"><span>${catalog[sceneCategory(entry.id)].title}</span>${icon('right', 14)}<bdi>${entry.number} <span>${title}</span></bdi></div>`;
export const sceneIntroduction = (content, id = 'scene-introduction') => `<div class="description"><article id="${id}" class="description-text">${content}</article>${button('expand-intro', msg.ui.expandNamed(icon('down', 14)), 'expand-intro', `hidden aria-expanded="false" aria-controls="${id}"`)}</div>`;

export async function copyText(value) {
  if (!navigator.clipboard?.writeText) throw new Error(msg.ui.copyFailed);
  await navigator.clipboard.writeText(value);
}

