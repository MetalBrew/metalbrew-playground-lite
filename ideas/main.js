import './style.css';
import ThumbsUp from '@icon-park/svg/es/icons/ThumbsUp';
import ThumbsDown from '@icon-park/svg/es/icons/ThumbsDown';
import Comment from '@icon-park/svg/es/icons/Comment';
import PlayOne from '@icon-park/svg/es/icons/PlayOne';
import CopyLink from '@icon-park/svg/es/icons/CopyLink';
import Inbox from '@icon-park/svg/es/icons/Inbox';
import Edit from '@icon-park/svg/es/icons/Edit';
import CheckOne from '@icon-park/svg/es/icons/CheckOne';
import Close from '@icon-park/svg/es/icons/Close';
import Add from '@icon-park/svg/es/icons/Add';
import Search from '@icon-park/svg/es/icons/Search';
import Back from '@icon-park/svg/es/icons/Back';
import Pic from '@icon-park/svg/es/icons/Pic';
import Video from '@icon-park/svg/es/icons/Video';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Delete from '@icon-park/svg/es/icons/Delete';
import LinkOne from '@icon-park/svg/es/icons/LinkOne';
import User from '@icon-park/svg/es/icons/User';

const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const glyph = (render) => render({ size: 20, theme: 'outline', strokeWidth: 3, fill: 'currentColor' }).replace(/<\?xml[^>]*\?>/, '').replace('<svg ', '<svg aria-hidden="true" ');
const icons = { up: glyph(ThumbsUp), down: glyph(ThumbsDown), comment: glyph(Comment), play: glyph(PlayOne), share: glyph(CopyLink), inbox: glyph(Inbox), edit: glyph(Edit), check: glyph(CheckOne), close: glyph(Close), add: glyph(Add), search: glyph(Search), reply: glyph(Back), picture: glyph(Pic), video: glyph(Video), refresh: glyph(Refresh), delete: glyph(Delete), link: glyph(LinkOne), user: glyph(User) };
const iconButton = (id, icon, label) => `<button id="${id}" class="quiet icon-button" aria-label="${label}" title="${label}">${icons[icon]}</button>`;
$('#copy-share').innerHTML = icons.share;
$('#inbox-button').insertAdjacentHTML('afterbegin', icons.inbox);
$('#inbox-button').childNodes.forEach((node) => { if (node.nodeType === Node.TEXT_NODE) node.textContent = ''; });
$('#create').innerHTML = `${icons.add} 提一个新想法`;
$('.search > span').innerHTML = icons.search;
$('#inbox-read-all').innerHTML = icons.check;
$('#retry').innerHTML = `${icons.refresh} 重新加载`;
$('#remove-image').innerHTML = icons.delete;
$('#import-image').innerHTML = icons.link;
document.querySelectorAll('[data-close]').forEach((button) => { button.innerHTML = icons.close; });

let tasks = [], categories = [], status = 'candidate', name = '', selectedTask = null, editorTask = null, editorImage = '/ideas/media/placeholder.webp', implementationTask = null;
let replyTarget = null, inbox = [], inboxTimer, inboxLoading = false;
let nameResolver, detailGeneration = 0, toastTimer, imageWorker, imageSequence = 0, imageBusy = false, saving = false;
const pending = new Set();
const safeHref = (value) => {
  try {
    if (/^\/(?!\/)[^\s\\]*$/.test(value)) return value;
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '#';
  } catch { return '#'; }
};
function notify(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4500);
}
async function api(path, options = {}) {
  const response = await fetch(`/api/ideas${path}`, { credentials: 'same-origin', ...options, headers: { ...(options.body && !(options.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || '暂时无法完成，请重试'), { status: response.status, code: body.code });
  return body;
}
const post = (path, data, method = 'POST') => api(path, { method, body: JSON.stringify(data) });
function profile() { $('#profile').innerHTML = `${icons.user}<span>${escape(name || '你的名字')}</span>`; }
async function ensureName() {
  if (name) return true;
  return askName();
}
function askName() {
  if (nameResolver) return nameResolver.promise;
  $('#name-error').textContent = '';
  $('#name-input').value = name;
  const promise = new Promise((resolve) => { nameResolver = { resolve }; });
  nameResolver.promise = promise;
  $('#name-dialog').showModal();
  $('#name-input').focus();
  return promise;
}
$('#name-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const result = await post('/session', { name: $('#name-input').value.trim() });
    name = result.name; profile(); void refreshInbox();
    const resolver = nameResolver; nameResolver = null;
    $('#name-dialog').close(); resolver?.resolve(true);
  } catch (error) { $('#name-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#name-dialog').addEventListener('close', () => {
  nameResolver?.resolve(false); nameResolver = null;
});
$('#profile').onclick = () => askName();
const voteControls = (t) => `<div class="vote-controls">${[1, -1].map((value) => `<button class="vote ${value === -1 ? 'down' : ''} ${t.myVote === value ? 'selected' : ''}" data-vote="${value}" data-id="${escape(t.id)}" aria-label="${value === 1 ? '支持' : '反对'}${escape(t.title)}，${value === 1 ? t.up : t.down} 票" aria-pressed="${t.myVote === value}" ${pending.has(t.id) ? 'disabled' : ''}>${icons[value === 1 ? 'up' : 'down']}<span>${value === 1 ? '支持' : '反对'}</span><strong>${value === 1 ? t.up : t.down}</strong></button>`).join('')}</div>`;
function voteBar(t) {
  const total = t.up + t.down;
  return `<div class="vote-summary"><div class="vote-totals"><span>支持 ${t.up} 票</span>${total ? '<span>共 ' + total + ' 票</span>' : ''}<span>反对 ${t.down} 票</span></div><div class="vote-bar ${total ? '' : 'no-votes'}" role="img" aria-label="支持 ${t.up} 票，反对 ${t.down} 票"><span class="support-bar" style="width:${total ? t.up / total * 100 : 0}%"></span><span class="oppose-bar" style="width:${total ? t.down / total * 100 : 0}%"></span></div></div>`;
}
function card(t) {
  const implemented = t.status === 'implemented';
  return `<article class="task-card ${implemented ? 'implemented' : ''}"><button class="card-open" data-open="${escape(t.id)}" aria-label="查看${escape(t.title)}详情"><div class="cover"><img src="${escape(safeHref(t.image))}" alt="${t.imageKind === 'placeholder' ? '' : escape(t.title)}" loading="lazy" decoding="async">${t.imageKind === 'placeholder' ? '<span class="placeholder-caption">暂无预览</span>' : t.imageKind === 'generated' ? '<span class="generated-caption">生成图片，仅作参考</span>' : ''}${implemented ? '<span class="media-badge">✓ 已实现</span>' : t.videos.length ? `<span class="media-badge">${icons.play}${t.videos.some((v) => v.label?.includes('合集')) ? '合集参考' : '视频参考'}</span>` : ''}</div><div class="card-copy"><span class="category">${escape(t.category)}</span><h2>${escape(t.title)}</h2><p>${escape(t.description)}</p></div></button>${voteBar(t)}<div class="card-footer">${implemented ? `<a class="implemented-link" href="${escape(safeHref(t.playgroundUrl))}" target="_blank" rel="noopener noreferrer">进入 Playground ↗</a><span class="locked-score">${t.up} 支持 · ${t.down} 反对</span>` : `${voteControls(t)}<button class="comment-count" data-open="${escape(t.id)}" title="查看讨论" aria-label="查看 ${t.commentCount} 条评论">${icons.comment}${t.commentCount}</button>`}</div></article>`;
}
function render() {
  const query = $('#search').value.trim().toLocaleLowerCase('zh-CN'), category = $('#category').value, sort = $('#sort').value;
  const filtered = tasks.filter((t) => (status === 'all' || t.status === status) && (!category || t.category === category) && (!query || `${t.title} ${t.description} ${t.category}`.toLocaleLowerCase('zh-CN').includes(query)));
  const comparators = {
    score: (a, b) => b.score - a.score,
    up: (a, b) => b.up - a.up || b.score - a.score,
    comments: (a, b) => b.commentCount - a.commentCount,
    recent: (a, b) => b.createdAt.localeCompare(a.createdAt),
  };
  if (comparators[sort]) filtered.sort(comparators[sort]);
  $('#candidate-count').textContent = tasks.filter((t) => t.status === 'candidate').length;
  $('#implemented-count').textContent = tasks.filter((t) => t.status === 'implemented').length;
  $('#list-summary').textContent = `${filtered.length} 个${status === 'implemented' ? '已实现任务' : '灵感'}`;
  $('#grid').innerHTML = filtered.length ? filtered.map(card).join('') : '<div class="empty">还没有符合条件的任务，试试其他关键词。</div>';
  document.querySelectorAll('[data-status]').forEach((b) => b.classList.toggle('active', b.dataset.status === status));
}
function replaceTask(task) {
  const index = tasks.findIndex((t) => t.id === task.id);
  if (index === -1) tasks.unshift(task); else tasks[index] = task;
  if (selectedTask?.id === task.id) selectedTask = task;
  render();
}
async function load() {
  $('#load-error').hidden = true;
  $('#grid').innerHTML = '<div class="empty loading">正在整理灵感…</div>';
  try {
    const [result, session] = await Promise.all([api('/tasks'), api('/session')]);
    tasks = result.tasks; categories = result.categories; name = session.name; profile(); void refreshInbox();
    const previousCategory = $('#category').value;
    $('#category').innerHTML = '<option value="">全部分类</option>' + categories.map((c) => `<option>${escape(c)}</option>`).join('');
    $('#category').value = previousCategory;
    $('#editor-form [name=category]').innerHTML = categories.map((c) => `<option>${escape(c)}</option>`).join('');
    render();
    const id = new URLSearchParams(location.hash.slice(1)).get('task');
    if (id && tasks.some((t) => t.id === id)) await openDetail(id);
  } catch (error) {
    $('#grid').innerHTML = '';
    $('#load-message').textContent = error.message;
    $('#load-error').hidden = false;
  }
}
$('#retry').onclick = load;
$('#search').oninput = render;
$('#category').onchange = render;
$('#sort').onchange = render;
document.querySelectorAll('[data-status]').forEach((b) => { b.onclick = () => { status = b.dataset.status; render(); }; });
async function vote(id, value) {
  if (pending.has(id) || !await ensureName()) return;
  const t = tasks.find((t) => t.id === id);
  if (!t || t.status === 'implemented') return;
  pending.add(id); render();
  if ($('#detail').open) renderDetail();
  try {
    const { task } = await post(`/tasks/${id}/vote`, { value: t.myVote === value ? 0 : value });
    replaceTask(task);
  } catch (error) {
    notify(error.message);
    if (error.status === 409) { const result = await api(`/tasks/${id}`).catch(() => null); if (result) replaceTask(result.task); }
  } finally {
    pending.delete(id); render();
    if ($('#detail').open) renderDetail();
  }
}
document.addEventListener('click', (event) => {
  const voteButton = event.target.closest('[data-vote]');
  if (voteButton) { void vote(voteButton.dataset.id, Number(voteButton.dataset.vote)); return; }
  const open = event.target.closest('[data-open]');
  if (open) void openDetail(open.dataset.open);
  const close = event.target.closest('[data-close]');
  if (close) document.getElementById(close.dataset.close).close();
});
document.querySelectorAll('dialog').forEach((dialog) => dialog.addEventListener('click', (event) => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } }));
async function openDetail(id, commentId = '') {
  replyTarget = null;
  const generation = ++detailGeneration;
  selectedTask = null;
  $('#detail-body').innerHTML = '<div class="detail-loading">正在打开任务…</div>';
  if (!$('#detail').open) $('#detail').showModal();
  history.replaceState(null, '', `${location.pathname}${location.search}#task=${encodeURIComponent(id)}`);
  try {
    const { task } = await api(`/tasks/${id}`);
    if (generation !== detailGeneration || !$('#detail').open) return;
    selectedTask = task; replaceTask(task); renderDetail();
    if (commentId) {
      const comment = document.getElementById(`comment-${commentId}`);
      comment?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      comment?.classList.add('comment-highlight');
    }
  } catch (error) { if (generation === detailGeneration) $('#detail-body').innerHTML = `<div class="empty"><p>${escape(error.message)}</p><button class="secondary" data-open="${escape(id)}">重试</button></div>`; }
}
window.addEventListener('hashchange', () => {
  const id = new URLSearchParams(location.hash.slice(1)).get('task');
  if (id && id !== selectedTask?.id) void openDetail(id);
  else if (!id && $('#detail').open) $('#detail').close();
});
$('#detail').addEventListener('close', () => {
  ++detailGeneration;
  $('#detail-body').querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
  selectedTask = null;
  history.replaceState(null, '', `${location.pathname}${location.search}`);
});
const date = (value) => new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
function taskDetails(t) {
  const d = t.details || {};
  const sections = [['implementation', t.status === 'implemented' ? '已实现内容' : '实现内容'], ['assets', '模型与素材'], ['logic', '交互逻辑']];
  return `<div class="task-plan">${d.scenario ? `<section class="scenario-section"><h3>具体场景</h3><p>${escape(d.scenario)}</p></section>` : ''}${d.reference ? `<aside class="reference-note"><span>参考资料</span><p>${escape(d.reference.summary)}</p><p>${escape(d.reference.embodiment || '')}${d.reference.pages?.length ? ` · 论文第 ${d.reference.pages.join('、')} 页` : ''}</p>${d.reference.environment ? `<p>${escape(d.reference.environment)}</p>` : ''}</aside>` : ''}<div class="plan-sections">${sections.filter(([key]) => d[key]?.length).map(([key, label]) => `<section><h3>${label}</h3><ul>${d[key].map((item) => `<li>${escape(item)}</li>`).join('')}</ul></section>`).join('')}</div>${d.steps?.length ? `<section class="steps-section"><h3>完成步骤</h3><ol>${d.steps.map((step) => `<li>${escape(step)}</li>`).join('')}</ol></section>` : ''}${d.success ? `<section class="success-section"><h3>完成条件</h3><p>${escape(d.success)}</p></section>` : ''}</div>`;
}
function renderDetail() {
  const t = selectedTask;
  if (!t) return;
  const draft = $('#comment-text')?.value || '';
  const oldMedia = $('#detail-body .detail-media');
  const mediaKey = JSON.stringify([t.image, t.imageKind, t.videos]);
  const keepMedia = oldMedia?.dataset.task === t.id && oldMedia.dataset.key === mediaKey ? oldMedia : null;
  const implemented = t.status === 'implemented';
  if (implemented) replyTarget = null;
  $('#detail-body').innerHTML = `<div class="detail-layout"><header class="detail-heading"><span class="category">${escape(t.category)} · ${escape(t.origin)}</span><h2 id="detail-title">${escape(t.title)}</h2><p class="description">${escape(t.description)}</p></header><div class="detail-media" data-task="${escape(t.id)}" data-key="${escape(mediaKey)}"><div id="media-view"></div>${t.videos.length ? `<div class="media-tabs" role="group" aria-label="任务媒体"><button data-media="0">${icons.picture}<span>封面</span></button>${t.videos.map((v, i) => `<button data-media="${i + 1}" title="${escape(v.label || '视频')}">${icons.video}<span>视频${t.videos.length > 1 ? ' ' + (i + 1) : ''}</span></button>`).join('')}</div>` : ''}<p class="media-note" id="media-note"></p></div><div class="detail-copy"><section class="detail-voting" aria-label="任务投票"><div><h3>${implemented ? '已实现 · 投票结果已锁定' : '想体验这个任务吗？'}</h3><p class="muted">${implemented ? '任务已上线，可以直接体验。' : '支持或反对，你的选择会影响下一个 Playground。'}</p></div>${implemented ? `<a class="primary" href="${escape(safeHref(t.playgroundUrl))}" target="_blank" rel="noopener noreferrer">进入 Playground ↗</a>` : voteControls(t)}${voteBar(t)}</section>${implemented ? '' : `<div class="detail-management">${iconButton('edit-task', 'edit', '编辑任务')}${iconButton('implement-task', 'check', '标记已实现')}</div>`}${taskDetails(t)}${t.sources?.length ? `<div class="source-links">${t.sources.map((source) => `<a href="${escape(safeHref(source.url))}" target="_blank" rel="noopener noreferrer">${escape(source.label)} ↗</a>`).join('')}</div>` : ''}<section class="comments"><h3>讨论 <span class="muted">${t.commentCount}</span></h3>${t.comments?.length ? t.comments.map((c) => {
    const parent = t.comments.find((p) => p.id === c.replyTo);
    return `<article class="comment" id="comment-${escape(c.id)}"><div class="comment-meta"><strong>${escape(c.name)}${c.isMine ? '<span class="mine-label">我</span>' : ''}</strong><time datetime="${escape(c.createdAt)}">${date(c.createdAt)}</time></div>${parent ? `<button class="reply-quote" data-parent="${escape(parent.id)}">回复 @${escape(parent.name)}：${escape(parent.text.slice(0, 100))}</button>` : ''}<p>${escape(c.text)}</p>${implemented ? '' : `<button class="quiet reply-button" title="回复 @${escape(c.name)}" aria-label="回复 @${escape(c.name)}" data-reply="${escape(c.id)}">${icons.reply}<span>回复</span></button>`}</article>`;
  }).join('') : '<p class="muted">还没有评论。</p>'}${implemented ? '' : '<form id="comment-form" class="comment-form"><div id="reply-context" hidden></div><textarea id="comment-text" maxlength="1000" rows="3" required placeholder="聊聊你想怎么玩，或为实现提个建议。" aria-label="评论内容"></textarea><p class="form-error" id="comment-error" role="alert"></p><button class="primary" type="submit">发表评论</button></form>'}</section></div></div>`;
  if (keepMedia) $('#detail-body .detail-media').replaceWith(keepMedia);
  else showMedia(t.videos.length ? 1 : 0);
  $('#detail-body').querySelectorAll('[data-media]').forEach((b) => { b.onclick = () => showMedia(Number(b.dataset.media)); });
  $('#detail-body').querySelectorAll('[data-parent]').forEach((b) => { b.onclick = () => document.getElementById(`comment-${b.dataset.parent}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
  if (!implemented) {
    $('#comment-text').value = draft;
    renderReplyContext();
    $('#detail-body').querySelectorAll('[data-reply]').forEach((b) => { b.onclick = () => {
      replyTarget = t.comments.find((c) => c.id === b.dataset.reply);
      const input = $('#comment-text');
      const mention = `@${replyTarget.name}`;
      if (!input.value.includes(mention)) input.value = `${input.value.trim()}${input.value.trim() ? ' ' : ''}${mention} `;
      renderReplyContext(); input.focus(); input.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }; });
    $('#edit-task').onclick = () => openEditor(t);
    $('#implement-task').onclick = () => openImplement(t);
    $('#comment-form').onsubmit = async (event) => {
      event.preventDefault();
      if (!await ensureName()) return;
      const button = event.submitter, content = $('#comment-text').value.trim();
      if (!content) return;
      button.disabled = true;
      try {
        const { task } = await post(`/tasks/${t.id}/comments`, { text: content, replyTo: replyTarget?.id || '' });
        $('#comment-text').value = ''; replyTarget = null; replaceTask(task); renderDetail(); void refreshInbox();
      } catch (error) { if ($('#comment-error')) $('#comment-error').textContent = error.message; }
      finally { button.disabled = false; }
    };
  }
}
function renderReplyContext() {
  const context = $('#reply-context');
  if (!context) return;
  context.hidden = !replyTarget;
  context.innerHTML = replyTarget ? `<span>回复 @${escape(replyTarget.name)}</span><button class="quiet icon-button" type="button" id="cancel-reply" title="取消回复" aria-label="取消回复">${icons.close}</button>` : '';
  if (replyTarget) $('#cancel-reply').onclick = () => { replyTarget = null; renderReplyContext(); };
}
function showMedia(index) {
  const t = selectedTask;
  if (!t) return;
  const video = t.videos[index - 1];
  $('#media-view').innerHTML = video ? `<video controls playsinline preload="metadata" poster="${escape(safeHref(t.image))}" src="${escape(safeHref(video.url))}"></video>` : `<img src="${escape(safeHref(t.image))}" alt="${t.imageKind === 'placeholder' ? '' : escape(t.title)}">${t.imageKind === 'placeholder' ? '<p class="placeholder-caption">暂无预览</p>' : t.imageKind === 'generated' ? '<span class="generated-caption">生成图片，仅作参考</span>' : ''}`;
  $('#media-note').textContent = video ? video.label : ({ collection: '封面来自任务合集', frame: '封面截取自参考视频', reference: '封面来自官方演示', screenshot: '现有 Playground 预览', paper: '封面来自原始论文中的对应任务图', generated: '生成图片，仅作参考' })[t.imageKind] || '';
  if (video) $('#media-note').innerHTML = `${escape(video.label)} · <a href="${escape(safeHref(video.url))}" target="_blank" rel="noopener noreferrer">打开原始视频 ↗</a>${t.imageKind === 'generated' ? ' · 视频封面为生成图片，仅作参考' : ''}`;
  $('#detail-body').querySelectorAll('[data-media]').forEach((b) => b.classList.toggle('active', Number(b.dataset.media) === index));
}
function editorPreview() {
  const hasImage = !editorImage.includes('placeholder');
  $('#editor-preview').hidden = !hasImage;
  $('#editor-preview').src = editorImage;
  $('#upload-label').textContent = hasImage ? '更换图片' : '选择图片';
}
async function openEditor(task = null) {
  if (!await ensureName()) return;
  editorTask = task;
  const form = $('#editor-form'); form.reset();
  $('#editor-title').textContent = task ? '编辑任务' : '提一个新想法';
  $('#save-task').textContent = task ? '保存修改' : '发布想法';
  form.elements.title.value = task?.title || '';
  form.elements.description.value = task?.description || '';
  form.elements.category.value = task?.category || '其他';
  form.elements.videoUrl.value = task?.videos?.[0]?.url || '';
  for (const key of ['scenario', 'implementation', 'assets', 'logic', 'steps', 'success']) {
    const value = task?.details?.[key];
    form.elements[key].value = Array.isArray(value) ? value.join('\n') : value || '';
  }
  $('.editor-details').open = Boolean(task?.details?.scenario);
  editorImage = task?.image || '/ideas/media/placeholder.webp';
  $('#editor-error').textContent = ''; editorPreview();
  $('#editor').showModal(); form.elements.title.focus();
}
$('#create').onclick = () => openEditor();
function compress(file) {
  imageWorker ??= new Worker(new URL('./image-worker.js', import.meta.url), { type: 'module' });
  const worker = imageWorker, id = ++imageSequence;
  return new Promise((resolve, reject) => {
    const done = (error, blob) => { clearTimeout(timeout); worker.removeEventListener('message', message); worker.removeEventListener('error', crash); error ? reject(new Error(error)) : resolve(blob); };
    const message = ({ data }) => { if (data.id === id) done(data.error, data.blob); };
    const crash = () => { done('图片转换失败，请更换图片后重试'); worker.terminate(); imageWorker = null; };
    const timeout = setTimeout(() => { done('图片处理超时，请更换图片'); worker.terminate(); imageWorker = null; }, 30000);
    worker.addEventListener('message', message); worker.addEventListener('error', crash);
    worker.postMessage({ id, file });
  });
}
async function upload(file) {
  if (imageBusy || !file) return;
  imageBusy = true;
  $('#save-task').disabled = true; $('#image-file').disabled = true; $('#import-image').disabled = true;
  $('#upload-label').textContent = '正在处理图片…'; $('#editor-error').textContent = '';
  try {
    const blob = await compress(file);
    const result = await api('/media', { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: blob });
    editorImage = result.image;
  } catch (error) { $('#editor-error').textContent = error.message; }
  finally {
    imageBusy = false; $('#save-task').disabled = false; $('#image-file').disabled = false; $('#import-image').disabled = false; editorPreview();
  }
}
$('#image-file').onchange = (event) => upload(event.target.files[0]);
$('#import-image').onclick = async () => {
  const value = $('#image-url').value.trim();
  if (!value || !value.startsWith('https://')) { $('#editor-error').textContent = '请填写 HTTPS 图片链接'; return; }
  const button = $('#import-image'); button.disabled = true;
  try {
    const response = await fetch(value, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('无法下载图片');
    if (Number(response.headers.get('content-length')) > 20 * 1024 * 1024) throw new Error('请选择小于 20 MB 的图片');
    const blob = await response.blob();
    await upload(blob);
  } catch { $('#editor-error').textContent = '无法读取此图片链接，请将图片保存后上传。'; }
  finally { button.disabled = false; }
};
$('#remove-image').onclick = () => { if (!imageBusy) { editorImage = '/ideas/media/placeholder.webp'; $('#image-file').value = ''; editorPreview(); } };
$('#editor-form').onsubmit = async (event) => {
  event.preventDefault();
  if (saving || imageBusy) return;
  saving = true; $('#save-task').disabled = true;
  const form = event.target;
  try {
    const data = { ...Object.fromEntries(new FormData(form)), image: editorImage, revision: editorTask?.revision };
    data.details = {};
    for (const key of ['scenario', 'success']) data.details[key] = data[key];
    for (const key of ['implementation', 'assets', 'logic', 'steps']) data.details[key] = data[key].split('\n').map((item) => item.trim()).filter(Boolean);
    const { task } = await post(editorTask ? `/tasks/${editorTask.id}` : '/tasks', data, editorTask ? 'PATCH' : 'POST');
    const isNew = !editorTask;
    replaceTask(task); $('#editor').close();
    if (isNew) { status = 'candidate'; $('#search').value = ''; $('#category').value = ''; $('#sort').value = 'recent'; render(); await openDetail(task.id); }
    else if ($('#detail').open) renderDetail();
    notify(isNew ? '新想法已加入候选' : '任务已更新');
  } catch (error) { $('#editor-error').textContent = error.message; }
  finally { saving = false; $('#save-task').disabled = false; }
};
async function openImplement(task) {
  if (!await ensureName()) return;
  implementationTask = task;
  $('#implement-form').reset(); $('#implement-error').textContent = '';
  $('#implement-dialog').showModal();
}
$('#implement-form').onsubmit = async (event) => {
  event.preventDefault();
  const button = event.submitter; button.disabled = true;
  try {
    const { task } = await post(`/tasks/${implementationTask.id}/implement`, { playgroundUrl: event.target.elements.playgroundUrl.value.trim() });
    replaceTask(task); $('#implement-dialog').close(); renderDetail(); notify('已实现，结果已锁定');
  } catch (error) { $('#implement-error').textContent = error.message; }
  finally { button.disabled = false; }
};
async function refreshInbox() {
  if (inboxLoading) return;
  inboxLoading = true;
  try {
    const result = await api('/inbox'); inbox = result.items;
    $('#inbox-count').textContent = result.unread;
    $('#inbox-count').hidden = !result.unread;
    if ($('#inbox-dialog').open) renderInbox();
    $('#inbox-error').textContent = '';
  } catch (error) { $('#inbox-error').textContent = error.message; }
  finally { inboxLoading = false; }
}
function renderInbox() {
  $('#inbox-read-all').disabled = !inbox.some((item) => !item.read);
  $('#inbox-items').innerHTML = inbox.length ? inbox.map((item) => `<button class="inbox-item ${item.read ? '' : 'unread'}" data-message="${escape(item.id)}"><span class="inbox-item-meta"><strong>${escape(item.name)}</strong><time>${date(item.createdAt)}</time></span><span class="inbox-kind">${item.kind === 'reply' ? '回复了你的评论' : '在你发布的任务下参与讨论'}</span><span class="inbox-task">${escape(item.taskTitle)}</span><span class="inbox-preview">${escape(item.text)}</span>${item.parentText ? `<span class="inbox-parent">你的评论：${escape(item.parentText.slice(0, 100))}</span>` : ''}</button>`).join('') : '<p class="empty">暂时没有新消息。评论的回复和你发布任务的讨论会出现在这里。</p>';
  $('#inbox-items').querySelectorAll('[data-message]').forEach((b) => { b.onclick = async () => {
    const item = inbox.find((value) => value.id === b.dataset.message);
    try {
      if (!item.read) await post('/inbox/read', { id: item.id });
      $('#inbox-dialog').close(); await openDetail(item.taskId, item.id); void refreshInbox();
    } catch (error) { $('#inbox-error').textContent = error.message; }
  }; });
}
$('#inbox-button').onclick = async () => {
  if (!await ensureName()) return;
  $('#inbox-dialog').showModal(); renderInbox(); await refreshInbox();
};
$('#inbox-read-all').onclick = async () => {
  if (!inbox.length) return;
  const button = $('#inbox-read-all'); button.disabled = true;
  try { await post('/inbox/read', { through: inbox[0].id }); await refreshInbox(); }
  catch (error) { $('#inbox-error').textContent = error.message; button.disabled = false; }
};
$('#copy-share').onclick = async () => {
  const button = $('#copy-share'); button.disabled = true;
  try {
    const result = await api('/share');
    try { await navigator.clipboard.writeText(result.url); notify('分享链接已复制'); }
    catch { $('#share-url').value = result.url; $('#share-dialog').showModal(); $('#share-url').select(); }
  } catch (error) { notify(error.message); }
  finally { button.disabled = false; }
};
$('#select-share').onclick = () => { $('#share-url').focus(); $('#share-url').select(); };
function scheduleInbox() {
  clearInterval(inboxTimer);
  if (!document.hidden) { inboxTimer = setInterval(() => { if (name) void refreshInbox(); }, 60000); }
}
document.addEventListener('visibilitychange', () => { scheduleInbox(); if (!document.hidden && name) void refreshInbox(); });
scheduleInbox();
void load();
