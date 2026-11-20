import './style.css';

const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icons = {
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M7 10v11H3V10h4Zm0 1 5-8c1.8 0 2.5 1.3 2 3l-1 4h6a2 2 0 0 1 2 2.5l-1.6 6A3.4 3.4 0 0 1 16 21H7"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M7 14V3H3v11h4Zm0-1 5 8c1.8 0 2.5-1.3 2-3l-1-4h6a2 2 0 0 0 2-2.5l-1.6-6A3.4 3.4 0 0 0 16 3H7"/></svg>',
  comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M20 16a3 3 0 0 1-3 3H8l-5 3V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3v10Z"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m9 5 11 7-11 7z"/></svg>',
};
let tasks = [], categories = [], status = 'candidate', name = '', selectedTask = null, editorTask = null, editorImage = '/ideas/media/placeholder.webp', implementationTask = null;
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
function profile() { $('#profile').textContent = name || '你的名字'; }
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
    name = result.name; profile();
    const resolver = nameResolver; nameResolver = null;
    $('#name-dialog').close(); resolver?.resolve(true);
  } catch (error) { $('#name-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#name-dialog').addEventListener('close', () => {
  nameResolver?.resolve(false); nameResolver = null;
});
$('#profile').onclick = () => askName();
const voteControls = (t) => `<div class="vote-controls">${[1, -1].map((value) => `<button class="vote ${value === -1 ? 'down' : ''} ${t.myVote === value ? 'selected' : ''}" data-vote="${value}" data-id="${escape(t.id)}" aria-label="${value === 1 ? '支持' : '反对'}${escape(t.title)}，${value === 1 ? t.up : t.down} 票" aria-pressed="${t.myVote === value}" ${pending.has(t.id) ? 'disabled' : ''}>${icons[value === 1 ? 'up' : 'down']}<span>${value === 1 ? t.up : t.down}</span></button>`).join('')}</div>`;
function card(t) {
  const implemented = t.status === 'implemented';
  return `<article class="task-card ${implemented ? 'implemented' : ''}"><button class="card-open" data-open="${escape(t.id)}" aria-label="查看${escape(t.title)}详情"><div class="cover"><img src="${escape(safeHref(t.image))}" alt="${t.imageKind === 'placeholder' ? '' : escape(t.title)}" loading="lazy" decoding="async">${t.imageKind === 'placeholder' ? '<span class="placeholder-caption">暂无预览</span>' : ''}${implemented ? '<span class="media-badge">✓ 已实现</span>' : t.videos.length ? `<span class="media-badge">${icons.play}${t.imageKind === 'collection' ? '合集参考' : '视频参考'}</span>` : ''}</div><div class="card-copy"><span class="category">${escape(t.category)}</span><h2>${escape(t.title)}</h2><p>${escape(t.description)}</p></div></button><div class="card-footer">${implemented ? `<a class="implemented-link" href="${escape(safeHref(t.playgroundUrl))}" target="_blank" rel="noopener noreferrer">进入 Playground ↗</a><span class="locked-score">${t.up} 支持 · ${t.down} 反对</span>` : `${voteControls(t)}<button class="comment-count" data-open="${escape(t.id)}" aria-label="查看 ${t.commentCount} 条评论">${icons.comment}${t.commentCount}</button>`}</div></article>`;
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
    tasks = result.tasks; categories = result.categories; name = session.name; profile();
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
async function openDetail(id) {
  const generation = ++detailGeneration;
  selectedTask = null;
  $('#detail-body').innerHTML = '<div class="detail-loading">正在打开任务…</div>';
  if (!$('#detail').open) $('#detail').showModal();
  history.replaceState(null, '', `${location.pathname}${location.search}#task=${encodeURIComponent(id)}`);
  try {
    const { task } = await api(`/tasks/${id}`);
    if (generation !== detailGeneration || !$('#detail').open) return;
    selectedTask = task; replaceTask(task); renderDetail();
  } catch (error) { if (generation === detailGeneration) $('#detail-body').innerHTML = `<div class="empty"><p>${escape(error.message)}</p><button class="secondary" data-open="${escape(id)}">重试</button></div>`; }
}
$('#detail').addEventListener('close', () => {
  ++detailGeneration;
  $('#detail-body').querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
  selectedTask = null;
  history.replaceState(null, '', `${location.pathname}${location.search}`);
});
const date = (value) => new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
function renderDetail() {
  const t = selectedTask;
  if (!t) return;
  const draft = $('#comment-text')?.value || '';
  const currentMedia = Number($('#detail-body .media-tabs .active')?.dataset.media || 0);
  const implemented = t.status === 'implemented';
  $('#detail-body').innerHTML = `<div class="detail-layout"><div class="detail-media"><div id="media-view"></div>${t.videos.length ? `<div class="media-tabs" role="group" aria-label="任务媒体"><button data-media="0">封面</button>${t.videos.map((v, i) => `<button data-media="${i + 1}">视频${t.videos.length > 1 ? ' ' + (i + 1) : ''}</button>`).join('')}</div>` : ''}<p class="media-note" id="media-note"></p></div><div class="detail-copy"><span class="category">${escape(t.category)} · ${escape(t.origin)}</span><h2 id="detail-title">${escape(t.title)}</h2><p class="description">${escape(t.description)}</p>${implemented ? `<div class="implemented-banner">✓ 已实现 · ${t.up} 票支持，${t.down} 票反对<a href="${escape(safeHref(t.playgroundUrl))}" target="_blank" rel="noopener noreferrer">进入 Playground ↗</a></div>` : `<div class="detail-actions">${voteControls(t)}<button id="edit-task" class="quiet">编辑</button><button id="implement-task" class="quiet">标记已实现</button></div>`}${t.sources?.length ? `<div class="source-links">${t.sources.map((s) => `<a href="${escape(safeHref(s.url))}" target="_blank" rel="noopener noreferrer">${escape(s.label)} ↗</a>`).join('')}</div>` : ''}<section class="comments"><h3>讨论 <span class="muted">${t.commentCount}</span></h3>${t.comments?.length ? t.comments.map((c) => `<article class="comment"><div class="comment-meta"><strong>${escape(c.name)}</strong><time datetime="${escape(c.createdAt)}">${date(c.createdAt)}</time></div><p>${escape(c.text)}</p></article>`).join('') : '<p class="muted">还没有评论。</p>'}${implemented ? '' : '<form id="comment-form" class="comment-form"><textarea id="comment-text" maxlength="1000" rows="2" required placeholder="你想怎么体验这个任务？" aria-label="评论内容"></textarea><p class="form-error" id="comment-error" role="alert"></p><button class="primary" type="submit">发表评论</button></form>'}</section></div></div>`;
  showMedia(currentMedia);
  $('#detail-body').querySelectorAll('[data-media]').forEach((b) => { b.onclick = () => showMedia(Number(b.dataset.media)); });
  if (!implemented) {
    $('#comment-text').value = draft;
    $('#edit-task').onclick = () => openEditor(t);
    $('#implement-task').onclick = () => openImplement(t);
    $('#comment-form').onsubmit = async (event) => {
      event.preventDefault();
      if (!await ensureName()) return;
      const button = event.submitter, content = $('#comment-text').value.trim();
      if (!content) return;
      button.disabled = true;
      try {
        const { task } = await post(`/tasks/${t.id}/comments`, { text: content });
        $('#comment-text').value = ''; replaceTask(task); renderDetail();
      } catch (error) { if ($('#comment-error')) $('#comment-error').textContent = error.message; }
      finally { button.disabled = false; }
    };
  }
}
function showMedia(index) {
  const t = selectedTask;
  if (!t) return;
  const video = t.videos[index - 1];
  $('#media-view').innerHTML = video ? `<video controls playsinline preload="metadata" poster="${escape(safeHref(t.image))}" src="${escape(safeHref(video.url))}"></video>` : `<img src="${escape(safeHref(t.image))}" alt="${t.imageKind === 'placeholder' ? '' : escape(t.title)}">${t.imageKind === 'placeholder' ? '<p class="placeholder-caption">暂无预览</p>' : ''}`;
  $('#media-note').textContent = video ? video.label : ({ collection: '封面来自任务合集', frame: '封面截取自参考视频', reference: '封面来自官方演示', screenshot: '现有 Playground 预览' })[t.imageKind] || '';
  if (video) $('#media-note').innerHTML = `${escape(video.label)} · <a href="${escape(safeHref(video.url))}" target="_blank" rel="noopener noreferrer">打开原始视频 ↗</a>`;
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
void load();
