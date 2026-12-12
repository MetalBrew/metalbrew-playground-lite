import { getStore } from '@edgeone/pages-blob';
import catalog from './catalog.json' with { type: 'json' };
import { limitWrites } from './limits.mjs';
import { categories, materialize, visibleTask, inboxItems } from './state.mjs';
import { ideasGate, publicURL, readSession, sessionCookie, sessionLifetime, responseJSON, shareLink } from './access.mjs';

const writeOptions = { cacheControl: 'no-store' };
let storage;
const defaultStore = () => storage ??= getStore({ name: 'playground-ideas', consistency: 'strong' });
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
async function limitedMap(values, action) {
  const output = new Array(values.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(16, values.length) }, async () => {
    for (;;) {
      const i = index++;
      if (i >= values.length) break;
      output[i] = await action(values[i]);
    }
  }));
  return output;
}
async function eventsFor(store, taskId = '') {
  const { blobs } = await store.list({ prefix: `events/${taskId ? taskId + '/' : ''}`, consistency: 'strong' });
  return (await limitedMap(blobs, async ({ key }) => {
    const event = await store.get(key, { type: 'json', consistency: 'strong' });
    return event ? { ...event, key: key.split('/').at(-1) } : null;
  })).filter(Boolean);
}
async function taskFor(store, id) {
  return materialize(catalog.filter((t) => t.id === id), await eventsFor(store, id)).find((t) => t.id === id) || fail('任务不存在', 404);
}
function text(value, label, max, required = true) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) fail(`${label}请填写${required ? '1—' : '不超过 '}${max} 个字`);
  return value.trim();
}
function safeURL(value, label, local = false) {
  if (!value) return '';
  if (typeof value !== 'string' || value.length > 2048) fail(`${label}格式不正确`);
  if (local && /^\/(?!\/)[^\s\\]*$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) fail(`${label}需要 HTTPS 地址`);
    return url.href;
  } catch { fail(`${label}需要 HTTPS 地址`); }
}
function detailFields(value, previous) {
  if (value === undefined) return previous || {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('详情格式不正确');
  const result = {};
  for (const key of ['scenario', 'success']) result[key] = text(value[key] ?? '', '详细说明', 4000, false);
  for (const key of ['implementation', 'assets', 'logic', 'steps']) {
    if (!Array.isArray(value[key]) || value[key].length > 20) fail('每个部分最多填写 20 项');
    result[key] = value[key].map((item) => text(item, '详细条目', 800));
  }
  if (previous?.reference) result.reference = previous.reference;
  return result;
}
function fields(body, previous) {
  const category = categories.includes(body.category) ? body.category : '其他';
  const image = body.image || '/ideas/media/placeholder.webp';
  if (!/^\/ideas\/media\/[a-zA-Z0-9_-]+\.webp$/.test(image) && !/^\/api\/ideas\/media\/[a-f0-9-]{36}\.webp$/.test(image)) fail('请先上传图片');
  const videos = [];
  if (body.videoUrl) videos.push(previous?.videos?.[0]?.url === body.videoUrl ? previous.videos[0] : { url: safeURL(body.videoUrl, '视频链接'), label: '任务演示' });
  if (previous?.videos?.length > 1) videos.push(...previous.videos.slice(1));
  return { title: text(body.title, '标题', 80), description: text(body.description, '描述', 3000), category, details: detailFields(body.details, previous?.details), image, imageKind: image.includes('placeholder') ? 'placeholder' : previous?.image === image ? previous.imageKind : 'upload', videos };
}
async function bodyJSON(request) {
  const bytes = await boundedBody(request, 64000);
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('内容格式不正确');
    return value;
  } catch { fail('内容格式不正确'); }
}
async function boundedBody(request, limit) {
  if (Number(request.headers.get('content-length')) > limit) fail('内容过大', 413);
  if (typeof request.body?.getReader !== 'function') {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > limit) fail('内容过大', 413);
    if (!bytes.byteLength) fail('内容为空');
    return bytes;
  }
  const reader = request.body.getReader();
  const chunks = []; let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) { await reader.cancel(); fail('内容过大', 413); }
    chunks.push(value);
  }
  const output = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}
export async function ideasRequest({ request, env }, storeFactory = defaultStore) {
  const gate = await ideasGate(request, env);
  if (gate) return gate;
  const url = publicURL(request), path = url.pathname.replace(/\/+$/, ''), method = request.method;
  if (method !== 'GET' && (request.headers.get('origin') !== url.origin || request.headers.get('sec-fetch-site') === 'cross-site')) return responseJSON({ error: '请从本页操作' }, 403);
  try {
    const store = storeFactory();
    const session = await readSession(request, store);
    if (path === '/api/ideas/share' && method === 'GET') return responseJSON({ url: shareLink(request) });
    if (path === '/api/ideas/inbox' && method === 'GET') {
      if (!session.id) return responseJSON({ items: [], unread: 0 });
      const allTasks = materialize(catalog, await eventsFor(store));
      const { blobs } = await store.list({ prefix: `inbox/${session.id}/`, consistency: 'strong' });
      const receipts = (await limitedMap(blobs, ({ key }) => store.get(key, { type: 'json', consistency: 'strong' }))).filter(Boolean);
      const through = receipts.map((r) => r.through || '').sort().at(-1) || '';
      const read = new Set(receipts.map((r) => r.id).filter(Boolean));
      const items = inboxItems(allTasks, session.id).map((item) => ({ ...item, read: item.id <= through || read.has(item.id) }));
      return responseJSON({ items: items.slice(0, 200), unread: items.filter((item) => !item.read).length });
    }
    if (path === '/api/ideas/inbox/read' && method === 'POST') {
      if (!session.id) fail('请先填写你的名字', 428);
      await limitWrites(store, request, session, 'inbox');
      const body = await bodyJSON(request);
      const id = body.id || body.through;
      if (!/^\d{13}-[a-f0-9-]{36}$/.test(id || '')) fail('消息编号无效');
      const key = `${Date.now()}-${crypto.randomUUID()}`;
      await store.setJSON(`inbox/${session.id}/${key}`, body.id ? { id } : { through: id }, writeOptions);
      return responseJSON({ saved: true });
    }
    if (path === '/api/ideas/session' && method === 'GET') return responseJSON({ name: session.name || '' });
    if (path === '/api/ideas/session' && method === 'POST') {
      await limitWrites(store, request, session, 'session');
      const body = await bodyJSON(request), name = text(body.name, '名字', 30);
      const key = session.key || (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
      await store.setJSON(`sessions/${key}`, { id: session.id || crypto.randomUUID(), name, exp: Date.now() + sessionLifetime * 1000 }, writeOptions);
      return responseJSON({ name }, 200, { 'Set-Cookie': sessionCookie(key, request) });
    }
    if (path === '/api/ideas/tasks' && method === 'GET') return responseJSON({ tasks: materialize(catalog, await eventsFor(store)).map((t) => visibleTask(t, session.id)), categories });
    const media = path.match(/^\/api\/ideas\/media\/([a-f0-9-]{36}\.webp)$/);
    if (media && method === 'GET') {
      const image = await store.get(`media/${media[1]}`, { type: 'arrayBuffer', consistency: 'strong' });
      return image ? new Response(image, { headers: { 'Cache-Control': 'private, max-age=86400', 'Content-Type': 'image/webp', 'X-Robots-Tag': 'noindex, noimageindex' } }) : responseJSON({ error: '图片不存在' }, 404);
    }
    const match = path.match(/^\/api\/ideas\/tasks\/([a-zA-Z0-9_-]{1,160})(?:\/(vote|comments|implement))?$/);
    if (match && method === 'GET' && !match[2]) return responseJSON({ task: visibleTask(await taskFor(store, match[1]), session.id, true) });
    if (!session.name) return responseJSON({ error: '请先填写你的名字', code: 'NAME_REQUIRED' }, 428);
    if (path === '/api/ideas/media' && method === 'POST') {
      await limitWrites(store, request, session, 'media');
      if (!request.headers.get('content-type')?.startsWith('image/webp')) fail('请上传 WebP 图片', 415);
      const bytes = await boundedBody(request, 700 * 1024);
      const signature = new TextDecoder('ascii');
      if (bytes.length < 30 || signature.decode(bytes.slice(0, 4)) !== 'RIFF' || signature.decode(bytes.slice(8, 12)) !== 'WEBP') fail('图片格式不正确', 415);
      const id = crypto.randomUUID();
      await store.set(`media/${id}.webp`, bytes.buffer, writeOptions);
      return responseJSON({ image: `/api/ideas/media/${id}.webp` }, 201);
    }
    if (path !== '/api/ideas/tasks' && !match) return responseJSON({ error: '接口不存在' }, 404);
    if ((path === '/api/ideas/tasks' && method !== 'POST') || (match && !['POST', 'PATCH'].includes(method))) return responseJSON({ error: '请求方法不支持' }, 405);
    await limitWrites(store, request, session, match?.[2] === 'vote' ? 'vote' : 'text');
    const body = await bodyJSON(request);
    let type, data, taskId = match?.[1], prior;
    if (!match) { type = 'create'; data = fields(body); taskId = crypto.randomUUID(); }
    else {
      prior = await taskFor(store, taskId);
      if (prior.status === 'implemented') fail('此任务已实现，结果已锁定', 409);
      if (!match[2] && method === 'PATCH') {
        if (body.revision !== prior.revision) fail('任务已更新，请重新打开后编辑', 409);
        type = 'edit'; data = fields(body, prior);
      } else if (match[2] === 'vote' && method === 'POST') {
        if (![1, 0, -1].includes(body.value)) fail('投票无效');
        type = 'vote'; data = { value: body.value };
      } else if (match[2] === 'comments' && method === 'POST') {
        const parent = body.replyTo ? prior.comments.find((c) => c.id === body.replyTo) : null;
        if (body.replyTo && !parent) fail('回复的评论不存在');
        type = 'comment'; data = { text: text(body.text, '评论', 1000), replyTo: parent?.id || '' };
      }
      else if (match[2] === 'implement' && method === 'POST') { type = 'implement'; data = { snapshot: prior, playgroundUrl: safeURL(text(body.playgroundUrl, 'Playground 链接', 2048), 'Playground 链接', true) }; }
      else fail('请求方法不支持', 405);
    }
    const previousTime = prior?.revision === 'seed' ? 0 : Number(prior?.revision?.split('-')[0]);
    const time = Math.max(Date.now(), (previousTime || 0) + 1);
    const key = `${String(time).padStart(13, '0')}-${crypto.randomUUID()}`;
    const event = { taskId, type, data, userId: session.id, name: session.name, at: new Date(time).toISOString() };
    await store.setJSON(`events/${taskId}/${key}`, event, writeOptions);
    const task = await taskFor(store, taskId);
    if (type !== 'implement' && task.status === 'implemented') fail('此任务已实现，结果已锁定', 409);
    return responseJSON({ task: visibleTask(task, session.id, true) }, type === 'create' || type === 'comment' ? 201 : 200);
  } catch (error) {
    if (!error.status) console.error('Ideas storage:', error.message);
    return responseJSON({ error: error.status ? error.message : '暂时无法读取或保存，请稍后重试', ...(!error.status ? { code: error.code || error.name || 'SERVICE_UNAVAILABLE' } : {}) }, error.status || 503, error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {});
  }
}
