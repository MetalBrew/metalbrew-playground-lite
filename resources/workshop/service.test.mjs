import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { workshopRequest } from './service.mjs';
import { agreement, checkPackage, coverPath } from './archive.mjs';

const manifest = readFileSync(new URL('../../src/scenes/blank/playground.json', import.meta.url));
const zip = (extra = {}) =>
  new Blob([
    zipSync({
      'playground.json': manifest,
      'scene/ui/home_zh.html': strToU8('<h1>测试</h1>'),
      'scene/ui/home_en.html': strToU8('<h1>Test</h1>'),
      'scene/models/world.xml': strToU8('<mujoco/>'),
      'scene/models/objects.xml': strToU8('<mujoco/>'),
      'scene/models/robot.json': strToU8('{"dt":0.002,"joints":["lift"],"home":[0],"qadr":[0]}'),
      'scene/models/camera.json': strToU8('{"camera":{"position":[1,1,1],"target":[0,0,0]}}'),
      'scene/models/scene.gltf': strToU8('{"asset":{"version":"2.0"},"scenes":[{}],"nodes":[],"buffers":[]}'),
      [coverPath]: readFileSync(new URL('../../src/workshop/benchy.webp', import.meta.url)),
      ...extra,
    }),
  ]);
const password = randomUUID();
const origin = 'https://lite.test';
const submit = { title: 'Example', summary: 'Test', author: 'A', consent: agreement, archive: zip() };

function setup() {
  const rows = new Map();
  const visitor = randomUUID();
  const store = {
    set: (key, value) => rows.set(key, value),
    setJSON: (key, value) => rows.set(key, value),
    get: (key) => rows.get(key),
    delete: (key) => rows.delete(key),
    list: ({ prefix }) => ({
      blobs: [...rows.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
    }),
  };
  return async (path, data, status = 200, source = origin, env = { ADMIN_PASSWORD: password }) => {
    const body = data && new FormData();
    if (body) for (const [k, v] of Object.entries({ visitor, ...data })) body.set(k, v);
    const request = new Request(origin + '/api/workshop/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin: source },
      body,
    });
    const response = await workshopRequest({ request, env }, store);
    assert.equal(response.status, status, path);
    return response.headers.get('content-type').includes('json') ? response.json() : response.bytes();
  };
}

test('package rejects private files, traversal, invalid covers and missing translation', async () => {
  for (const path of [
    'scene/.env.local',
    '../escape',
    'a\\b',
    'id_rsa',
    'scene/ui/home_en.html',
    coverPath,
  ]) {
    const bytes = new Uint8Array(await zip({ [path]: new Uint8Array() }).arrayBuffer());
    assert.throws(() => checkPackage(bytes));
  }
});

test('reject unreadable archives and unusable robot, camera or glTF configurations', async () => {
  assert.throws(() => checkPackage(strToU8('not a ZIP')));
  for (const name of ['robot.json', 'camera.json', 'scene.gltf']) {
    const invalid = zip({ ['scene/models/' + name]: strToU8('{}') });
    const bytes = new Uint8Array(await invalid.arrayBuffer());
    assert.throws(() => checkPackage(bytes), /Invalid scene/);
  }
});

test('origin, consent, identity and administrator checks', async () => {
  const call = setup();
  await call('publish', submit, 403, 'https://third.test');
  await call('publish', { ...submit, archive: new Blob([new Uint8Array(4 * 1024 * 1024 + 1)]) }, 413);
  await call('publish', { ...submit, consent: '' }, 403);
  await call('publish', { ...submit, author: ' ' }, 400);
  await call('admin', { password }, 503, origin, { ADMIN_PASSWORD: '' });
  await call('admin', { password: 'wrong' }, 403);
  const post = await call('publish', submit, 201);
  assert.equal(post.email, undefined);
  assert.equal(post.published, undefined);
  assert.equal(post.owner, undefined);
  await call('status/' + post.id, { visitor: randomUUID() }, 403);
  await call('remove/' + post.id, { visitor: randomUUID() }, 403);
});

test('moderation gates content, authors can withdraw after rejection', async () => {
  const call = setup();
  const { id } = await call('publish', { ...submit, email: 'public (at) lab' }, 201);
  assert.equal((await call('admin', { password })).posts[0].status, 'pending');
  const hidden = async () => {
    assert.deepEqual(await call('list'), []);
    for (const name of ['cover', 'detail', 'download']) await call(name + '/' + id, null, 404);
    await call('comment/' + id, { author: 'B', text: 'X', consent: agreement }, 404);
  };
  await hidden();
  assert.equal((await call('inspect/' + id, { password, archive: true })).length, submit.archive.size);
  await call('review/' + id, { password, status: 'rejected' }, 400);
  await call('review/' + id, { password, status: 'rejected', reason: 'Missing license' });
  await hidden();
  assert.equal((await call('status/' + id, {})).reason, 'Missing license');
  await call('remove/' + id, {});
  assert.deepEqual(await call('admin', { password }), { posts: [], comments: [] });
});

test('approval, feedback, removal, unlisting and cleanup', async () => {
  const call = setup();
  const { id } = await call('publish', { ...submit, email: 'public (at) lab' }, 201);
  await call('review/' + id, { password, status: 'approved' });
  const [item] = await call('list');
  assert.equal(item.imports, 0);
  for (let i = 0; i < 2; i++) assert.equal((await call('import/' + id, {})).imports, 1);
  await call('like/' + id, { liked: true });
  assert.deepEqual(await call('list'), [{ ...item, imports: 1, likes: 1 }]);
  assert.ok(item.published >= item.submitted);
  assert.equal(item.email, 'public (at) lab');
  assert.ok((await call('cover/' + id)).length);
  assert.equal((await call('download/' + id)).length, submit.archive.size);
  for (const liked of [true, true, false]) assert.equal((await call('like/' + id, { liked })).likes, +liked);
  await call('report/' + id, { reason: 'Please review' });
  assert.equal((await call('inspect/' + id, { password })).reports.length, 1);
  await call('comment/' + id, { author: 'B', text: 'x' }, 403);
  await call('review/' + id, { password, status: 'rejected', reason: 'Review' });
  await call('download/' + id, null, 404);
  assert.equal((await call('admin', { password })).posts[0].reports, 0);
  await call('remove/' + id, { visitor: randomUUID(), password });
  assert.deepEqual(await call('admin', { password }), { posts: [], comments: [] });
});

test('new comments stay private until reviewed, and approved comments can be removed', async () => {
  const call = setup();
  const { id } = await call('publish', submit, 201);
  await call('review/' + id, { password, status: 'approved' });
  const visitor = randomUUID();
  const send = (text) => call('comment/' + id, { visitor, author: 'B', text, consent: agreement }, 201);
  const detail = async (data) => (await call('detail/' + id, data)).comments;
  const reviews = async () => (await call('admin', { password })).comments;
  const first = await send('A comment awaiting review');
  const comment = first.id;
  assert.equal(first.status, 'pending');
  assert.equal(first.published, undefined);
  assert.equal(first.owner, undefined);
  assert.deepEqual(await detail(), []);
  assert.deepEqual(await detail({ visitor: randomUUID() }), []);
  assert.deepEqual(await detail({ visitor }), [first]);
  assert.deepEqual(await reviews(), [{ ...first, project: id, title: submit.title }]);
  await call('review/' + id, { comment, status: 'approved', password: 'wrong' }, 403);
  await call('remove/' + id, { visitor, comment }, 403);
  await call('review/' + id, { comment, password, status: 'approved' });
  const [published] = await detail();
  assert.equal(published.id, comment);
  assert.equal(published.status, 'approved');
  assert.ok(published.published >= first.submitted);
  assert.deepEqual(await reviews(), [{ ...published, project: id, title: submit.title }]);
  await call('remove/' + id, { comment, password });
  assert.deepEqual(await detail({ visitor }), []);

  const second = await send('A comment to reject');
  await call('review/' + id, {
    comment: second.id,
    password,
    status: 'rejected',
    reason: 'Not for publication',
  });
  assert.deepEqual(await detail(), []);
  assert.equal((await detail({ visitor }))[0].status, 'rejected');
  assert.equal((await reviews())[0].status, 'rejected');
  assert.equal((await call('inspect/' + id, { password })).comments[0].reason, 'Not for publication');
});

test('only bounded manifests and portable file names can be published', async () => {
  const call = setup();
  for (const name of ['C:/example', 'log\n.txt', 'scene/\u202ex']) {
    await call('publish', { ...submit, archive: zip({ [name]: strToU8('test') }) }, 400);
  }
  const config = { ...JSON.parse(manifest), effectors: [] };
  await call(
    'publish',
    { ...submit, archive: zip({ 'playground.json': strToU8(JSON.stringify(config)) }) },
    400,
  );
});

test('OBJ simplification reduces a plain mesh and rejects attributed geometry', async () => {
  const { simplifyOBJ } = await import('../../src/workshop/optimize.js');
  const source = readFileSync(new URL('../../src/scenes/blank/models/benchy.obj', import.meta.url), 'utf8');
  const result = await simplifyOBJ(source, 4800);
  assert.ok(result.after > 0 && result.after < result.before && result.text.length < source.length);
  await assert.rejects(simplifyOBJ('usemtl paint\n' + source, 4800));
});

test('serverless arrayBuffer requests preserve UTF-8 fields and binary ZIP contents', async () => {
  const body = new FormData();
  for (const [key, value] of Object.entries({ ...submit, visitor: randomUUID(), title: '潮汐信标' }))
    body.set(key, value);
  const req = new Request(origin + '/api/workshop/publish', { method: 'POST', headers: { origin }, body });
  const request = {
    method: req.method,
    url: req.url,
    headers: req.headers,
    arrayBuffer: () => req.arrayBuffer(),
  };
  const data = new Map();
  const response = await workshopRequest(
    { request, env: {} },
    {
      set: (key, bytes) => data.set(key, bytes),
      setJSON() {},
      list: () => ({ blobs: [] }),
    },
  );
  assert.equal(response.status, 201);
  const item = await response.json();
  assert.equal(item.title, '潮汐信标');
  assert.deepEqual(data.get('download/' + item.id), await submit.archive.arrayBuffer());
});

test('geometry review distinguishes CAD from same-name meshes without removing either', async () => {
  const { geometryReview } = await import('../../src/workshop/optimize.js');
  const files = [
    'scene/models/Box.STEP',
    'upload/box.obj',
    'rail.igs',
    'hull.stl',
    'view.glb',
    'paper.txt',
  ].map((path) => ({ path }));
  assert.deepEqual(geometryReview(files), {
    cad: ['scene/models/Box.STEP', 'rail.igs'],
    meshes: ['upload/box.obj', 'hull.stl', 'view.glb'],
    matchingCADNames: ['upload/box.obj'],
  });
});

test('comment pages count only reviews visible to the current reader', async () => {
  const call = setup();
  const { id } = await call('publish', submit, 201);
  await call('review/' + id, { password, status: 'approved' });
  for (let i = 0; i < 9; i++) {
    const comment = await call(
      'comment/' + id,
      { visitor: randomUUID(), author: 'A', text: String(i), consent: agreement },
      201,
    );
    await call('review/' + id, { password, comment: comment.id, status: 'approved' });
  }
  await call(
    'comment/' + id,
    { visitor: randomUUID(), author: 'B', text: 'Pending', consent: agreement },
    201,
  );
  const first = await call('detail/' + id, { page: 1 });
  const last = await call('detail/' + id, { page: 3 });
  assert.deepEqual([first.total, first.pages, first.comments.length], [9, 2, 8]);
  assert.deepEqual([last.page, last.comments.length], [2, 1]);
  assert.equal(new Set([...first.comments, ...last.comments].map((row) => row.id)).size, 9);
  await call('detail/' + id, { page: 0 }, 400);
});

test('Workshop detects a single motion, moderates it, then serves the original archive', async () => {
  const call = setup();
  const npy = Uint8Array.of(147, 78, 85, 77, 80, 89);
  const entries = {
    'metadata.json': strToU8(
      JSON.stringify({
        name: 'Nod',
        version: 1,
        robot: 'D01',
        modelVersion: 1,
        interfaceVersion: 1,
        validation: { passed: true },
      }),
    ),
    'motion.json': strToU8(
      JSON.stringify({
        duration: 1,
        loop: false,
        tracks: {
          head: [
            [0, 0],
            [1, 0],
          ],
        },
      }),
    ),
    'motion.npz': zipSync(
      Object.fromEntries(
        ['joint_pos', 'joint_names', 'robot', 'fps', 'loop'].map((name) => [name + '.npy', npy]),
      ),
    ),
    'preview.webp': readFileSync(new URL('../../src/workshop/benchy.webp', import.meta.url)),
  };
  for (const invalid of [
    { 'other.py': strToU8('private') },
    { 'motion.npz': zipSync({}) },
    { 'metadata.json': strToU8('{}') },
    { 'motion.json': strToU8('{}') },
    { 'speech.flac': npy },
  ])
    assert.throws(() => checkPackage(zipSync({ ...entries, ...invalid })));
  const data = zipSync(entries);
  const { id } = await call('publish', { ...submit, archive: new Blob([data]), kind: 'project' }, 201);
  assert.deepEqual(await call('list'), []);
  await call('review/' + id, { password, status: 'approved' });
  const [post] = await call('list');
  assert.equal(post.kind, 'motion');
  assert.equal(post.cover, true);
  assert.deepEqual(await call('download/' + id), data);
  await call('remove/' + id, {});
  assert.deepEqual(await call('list'), []);
});
