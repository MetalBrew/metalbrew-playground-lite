import busboy from 'busboy';
import { Blob } from 'node:buffer';
import { finished } from 'node:stream/promises';
import { randomUUID, createHash } from 'node:crypto';
import { authorized, sameOrigin, json } from '../edgeone/access.mjs';
import { limitWrites } from '../edgeone/limits.mjs';
import { checkAdmin } from '../edgeone/admin.mjs';
import { agreement, maxPackage, checkPackage } from './archive.mjs';

const options = { cacheControl: 'no-store' };
const reject = (error, status = 400) => {
  throw Object.assign(Error(error), { status });
};
function text(form, key, length, required = true) {
  const value = form.get(key) ?? '';
  if (typeof value !== 'string' || value.length > length || (required && !value.trim()))
    reject('Invalid ' + key);
  return value.trim();
}
async function fields(request, limit) {
  const type = request.headers.get('content-type');
  if (!type?.startsWith('multipart/form-data;')) reject('Expected form data', 415);
  if (+request.headers.get('content-length') > limit) reject('Upload too large', 413);
  const chunks = [];
  let length = 0;
  if (typeof request.body?.getReader === 'function') {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((length += value.byteLength) > limit) {
        await reader.cancel();
        reject('Upload too large', 413);
      }
      chunks.push(value);
    }
  } else {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > limit) reject('Upload too large', 413);
    chunks.push(new Uint8Array(bytes));
  }
  const form = new Map();
  let invalid = false;
  try {
    const parser = busboy({
      headers: { 'content-type': type },
      limits: { fields: 16, files: 1, fieldSize: 8192 },
    });
    const put = (key, value) => {
      if (form.has(key)) invalid = true;
      form.set(key, value);
    };
    parser.on('field', (key, value, info) => {
      if (info.valueTruncated) invalid = true;
      put(key, value);
    });
    parser.on('file', (key, file) => {
      if (key !== 'archive') invalid = true;
      const parts = [];
      file.on('data', (part) => parts.push(part));
      file.on('error', () => {
        invalid = true;
      });
      file.on('end', () => put(key, new Blob(parts)));
    });
    for (const event of ['filesLimit', 'fieldsLimit'])
      parser.on(event, () => {
        invalid = true;
      });
    const done = finished(parser);
    parser.end(Buffer.concat(chunks));
    await done;
  } catch {
    reject('Invalid form data');
  }
  if (invalid) reject('Invalid form fields');
  return form;
}
const sha = (value) => createHash('sha256').update(value).digest('hex');
const publicFields = ({ owner, consent, reason, ...post }) => post;
const published = (post) => post?.status === 'approved';
const commentTime = (comment) => comment.published ?? comment.submitted;
const uid = () => randomUUID();
const identifier = /^[a-f0-9-]{36}$/;
const binary = (bytes, type) =>
  new Response(bytes, {
    headers: {
      'Content-Type': type,
      'Cache-Control': type === 'image/webp' ? 'private, max-age=60' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(type === 'application/zip' && { 'Content-Disposition': 'attachment; filename="workshop.zip"' }),
    },
  });

export async function workshopRequest({ request, env, clientIp }, store) {
  try {
    const url = new URL(request.url);
    const host = request.headers.get('eo-pages-host');
    if (host && !/^[a-z0-9.-]+$/i.test(host)) reject('Invalid host');
    const origin = host ? 'https://' + host.toLowerCase() : url.origin;
    if (
      !sameOrigin(request, origin) ||
      (request.method === 'POST' && request.headers.get('origin') !== origin)
    )
      reject('Same origin required', 403);
    if (!(await authorized(request, env, new URL(origin).host))) reject('Sign in required', 401);
    const route = url.pathname.match(
      /^\/api\/workshop\/(admin|review|inspect|status|list|publish|detail|download|cover|import|like|comment|remove|report)(?:\/([a-f0-9-]{36}))?$/,
    );
    if (!route) reject('Not found', 404);
    const [, action, id] = route;
    const detailSession = action === 'detail' && request.method === 'POST';
    const write = [
      'admin',
      'review',
      'inspect',
      'status',
      'publish',
      'import',
      'like',
      'comment',
      'remove',
      'report',
    ].includes(action);
    if (!detailSession && request.method !== (write ? 'POST' : 'GET')) reject('Invalid method', 405);
    if (Boolean(id) === ['list', 'publish', 'admin'].includes(action)) reject('Invalid ID');
    const get = (key) => store.get(key, { type: 'json' });
    const put = (key, value) => store.setJSON(key, value, options);
    const list = async (prefix) => (await store.list({ prefix })).blobs.map((blob) => blob.key);
    const comments = (project) => 'comments/' + project + '/';
    const likes = (project) => 'likes/' + project + '/';
    const imports = (project) => 'imports/' + project + '/';
    const record = 'posts/' + id;
    const form =
      (write || detailSession) && (await fields(request, action === 'publish' ? maxPackage + 16384 : 10000));
    const visitor = form && text(form, 'visitor', 36);
    if (form && !identifier.test(visitor)) reject('Invalid session');
    const owner = visitor && sha(visitor);
    const admin =
      ['admin', 'inspect', 'review'].includes(action) || (action === 'remove' && form.has('password'));
    if (admin) await checkAdmin({ request, env, clientIp }, store, form.get('password'));
    if (action === 'list' || action === 'admin') {
      const keys = await list('posts/');
      const items = [];
      for (let n = 0; n < keys.length; n += 12) {
        const rows = await Promise.all(keys.slice(n, n + 12).map(get));
        items.push(...rows.filter((row) => (admin ? row : published(row))).map(publicFields));
      }
      items.sort((a, b) => (b.published ?? b.submitted) - (a.published ?? a.submitted));
      if (admin) {
        const reports = await list('reports/');
        for (const item of items)
          item.reports = reports.filter((key) => key.startsWith('reports/' + item.id + '/')).length;
        const projects = new Map(items.filter(published).map((item) => [item.id, item.title]));
        const keys = (await list('comments/')).filter((key) => projects.has(key.split('/')[1]));
        const reviews = [];
        for (let n = 0; n < keys.length; n += 12) {
          const batch = keys.slice(n, n + 12);
          const rows = await Promise.all(batch.map(get));
          rows.forEach((row, index) => {
            if (!row) return;
            const project = batch[index].split('/')[1];
            reviews.push({ ...publicFields(row), project, title: projects.get(project) });
          });
        }
        return json({ posts: items, comments: reviews });
      }
      const counts = async (prefix) => {
        const totals = new Map();
        for (const key of await list(prefix)) {
          const project = key.split('/')[1];
          totals.set(project, (totals.get(project) ?? 0) + 1);
        }
        return totals;
      };
      const [votes, uses] = await Promise.all([counts('likes/'), counts('imports/')]);
      return json(
        items.map((item) => ({ ...item, likes: votes.get(item.id) ?? 0, imports: uses.get(item.id) ?? 0 })),
      );
    }
    const post = id && (await get(record));
    if (id && !post) reject('Not found', 404);
    if (action === 'status') {
      if (post.owner !== owner) reject('Not authorized', 403);
      return json({ ...publicFields(post), reason: post.reason });
    }
    if (action === 'review') {
      const status = text(form, 'status', 10);
      if (!['approved', 'rejected'].includes(status)) reject('Invalid status');
      const reason = text(form, 'reason', 600, status === 'rejected');
      const reviewed = Date.now();
      if (form.has('comment')) {
        if (!published(post)) reject('Submission is not published', 409);
        const target = text(form, 'comment', 36);
        if (!identifier.test(target)) reject('Invalid comment');
        const commentKey = comments(id) + target;
        const comment = await get(commentKey);
        if (!comment) reject('Not found', 404);
        if (comment.status !== 'pending') reject('Comment has already been reviewed', 409);
        await put(commentKey, {
          ...comment,
          status,
          reason,
          reviewed,
          ...(status === 'approved' && { published: reviewed }),
        });
        return json({ status });
      }
      await put(record, {
        ...post,
        status,
        reason,
        reviewed,
        ...(status === 'approved' && { published: post.published ?? reviewed }),
      });
      const reports = await list('reports/' + id + '/');
      await Promise.all(reports.map((key) => store.delete(key)));
      return json({ status });
    }
    if (action === 'inspect' && form.get('archive') === 'true') {
      return binary(await store.get('download/' + id, { type: 'arrayBuffer' }), 'application/zip');
    }
    if (!published(post) && !admin && !['publish', 'remove'].includes(action)) reject('Not found', 404);
    if (action === 'cover' || action === 'download') {
      const bytes = await store.get(action + '/' + id, { type: 'arrayBuffer' });
      if (!bytes) reject('Not found', 404);
      return binary(bytes, action === 'cover' ? 'image/webp' : 'application/zip');
    }
    if (action === 'detail' || action === 'inspect') {
      const [votes, keys] = await Promise.all([list(likes(id)), list(comments(id))]);
      const rows = [];
      for (let start = 0; start < keys.length; start += 12) {
        for (const row of await Promise.all(keys.slice(start, start + 12).map(get))) {
          if (!row || !(admin || published(row) || (owner && row.owner === owner))) continue;
          rows.push({ ...publicFields(row), ...(admin && { reason: row.reason }) });
        }
      }
      const extra = admin
        ? { reason: post.reason, reports: await Promise.all((await list('reports/' + id + '/')).map(get)) }
        : {};
      rows.sort((a, b) => commentTime(b) - commentTime(a) || a.id.localeCompare(b.id));
      if (admin) return json({ ...publicFields(post), ...extra, comments: rows });
      const requested = Number((form && form.get('page')) || 1);
      if (!Number.isSafeInteger(requested) || requested < 1) reject('Invalid page');
      const size = 8,
        pages = Math.max(1, Math.ceil(rows.length / size));
      const page = Math.min(requested, pages);
      return json({
        ...publicFields(post),
        likes: votes.length,
        liked: votes.includes(likes(id) + owner),
        total: rows.length,
        page,
        pages,
        comments: rows.slice((page - 1) * size, page * size),
      });
    }
    if (!admin)
      await limitWrites(
        store,
        request,
        { id: form.has('session') ? sha(text(form, 'session', 36)) : owner },
        action === 'publish' ? 'media' : ['like', 'import', 'remove'].includes(action) ? 'vote' : 'text',
        clientIp,
      );
    if (action === 'remove') {
      if (form.has('comment')) {
        if (!admin) reject('Not authorized', 403);
        const comment = text(form, 'comment', 36);
        if (!identifier.test(comment)) reject('Invalid comment');
        await store.delete(comments(id) + comment);
      } else {
        if (!admin && post.owner !== owner) reject('Not authorized', 403);
        await store.delete(record);
        const keys = [
          'download/' + id,
          'cover/' + id,
          ...(await list(comments(id))),
          ...(await list(likes(id))),
          ...(await list(imports(id))),
          ...(await list('reports/' + id + '/')),
        ];
        await Promise.all(keys.map((k) => store.delete(k)));
      }
      return json({ removed: true });
    }
    if (action === 'report') {
      await put('reports/' + id + '/' + uid(), { reason: text(form, 'reason', 600), created: Date.now() });
      return json({ sent: true });
    }
    if (action === 'import') {
      await put(imports(id) + owner, { at: Date.now() });
      return json({ imports: (await list(imports(id))).length });
    }
    if (action === 'like') {
      const key = likes(id) + owner;
      if (form.get('liked') === 'true') await put(key, { at: Date.now() });
      else await store.delete(key);
      return json({ likes: (await list(likes(id))).length });
    }
    if (form.get('consent') !== agreement) reject('Community agreement required', 403);
    const item = { id: uid(), author: text(form, 'author', 40), consent: agreement };
    if (action === 'comment') {
      Object.assign(item, { owner, submitted: Date.now(), status: 'pending' });
      item.text = text(form, 'text', 1000);
      await put(comments(id) + item.id, item);
      return json(publicFields(item), 201);
    }
    item.owner = owner;
    item.submitted = Date.now();
    item.status = 'pending';
    item.title = text(form, 'title', 80);
    item.summary = text(form, 'summary', 600);
    const email = text(form, 'email', 256, false);
    if (email) item.email = email;
    const file = form.get('archive');
    if (file?.size > maxPackage) reject('WorkShop ZIP > 4 MiB', 413);
    if (!(file instanceof Blob) || !file.size) reject('Expected ZIP');
    const bytes = await file.arrayBuffer();
    let cover;
    try {
      ({ cover } = checkPackage(new Uint8Array(bytes)));
    } catch {
      reject('Invalid workspace ZIP');
    }
    item.size = file.size;
    if (cover) {
      await store.set('cover/' + item.id, cover.slice().buffer, options);
      item.cover = true;
    }
    try {
      await store.set('download/' + item.id, bytes, options);
      await put('posts/' + item.id, item);
    } catch (error) {
      await Promise.allSettled(['cover/', 'download/'].map((prefix) => store.delete(prefix + item.id)));
      throw error;
    }
    return json(publicFields(item), 201);
  } catch (error) {
    return error.status >= 400 && (error.status < 500 || error.message.startsWith('ADMIN_PASSWORD'))
      ? json({ error: error.message }, error.status)
      : json({ error: 'WorkShop unavailable' }, 503);
  }
}
