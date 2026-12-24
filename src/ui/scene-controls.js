import { escape } from './escape.js';
import { msg } from '../locales/index.js';
import { icon } from './lite-icons.js';
import { featureTags } from '../scenes/features.js';
import { catalog, sceneCategory, workshop } from '../scenes/index.js';

export const button = (action, text, cls = '', extra = '') =>
  `<button type="button" data-action="${action}" class="${cls}" ${extra}>${text}</button>`;
const sceneBreadcrumb = (entry) =>
  `<div class="breadcrumb"><span>${(catalog[sceneCategory(entry.id)] ?? workshop).title}</span>${icon('right', 14)}<bdi>${entry.number} <span>${escape(entry.title)}</span></bdi></div>`;
export function sceneIntroduction(entry, content, id = 'scene-introduction') {
  return `<section class="scene-introduction" aria-labelledby="scene-heading">
    ${sceneBreadcrumb(entry)}
    <h1 id="scene-heading">${escape(entry.title)}</h1>
    ${featureTags(entry, { labels: true })}
    <article id="${id}"><div class="description-text">${content}</div></article>
  </section>`;
}
export function updateIntroduction(article, content) {
  const body = article.querySelector('.description-text');
  if (content !== undefined) body.innerHTML = content;
  const heading = body.querySelector(':scope > h1');
  if (!heading) return;
  article.parentElement.querySelector('#scene-heading').replaceChildren(...heading.childNodes);
  heading.remove();
}
export async function copyText(value) {
  if (!navigator.clipboard?.writeText) throw new Error(msg.ui.copyFailed);
  await navigator.clipboard.writeText(value);
}
