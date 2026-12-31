import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'vite';
import { chooseChat, directory, turns } from '../../src/create/storage.js';
import { createPermission } from '../../src/create/permission.js';
import {
  beginChanges,
  finishChanges,
  openWorkspace,
  parseDocument,
  uniquePath,
} from '../../src/workspace/store.js';
import { importAttachments } from '../../src/create/attachments.js';
import { changeSummary } from '../../src/create/change-summary.js';
import { createExecution } from '../../src/create/session.js';

const mainFile = 'notebooks/notebook.ipynb';
const base = new Map([['src/script.py', 'print(1)']]);
function open(id, initial = base) {
  globalThis.window ??= new EventTarget();
  globalThis.document ??= { querySelectorAll: () => [] };
  return openWorkspace(id, initial);
}
test.afterEach(() => {
  delete globalThis.window;
  delete globalThis.document;
});
const unloading = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

test('Only changed examples retain editor state. Chat spans examples and survives project reset.', () => {
  const a = open('A'),
    b = open('B');
  a.state.view.scroll = 80;
  assert.equal(open('A').state.view.scroll, undefined);
  a.write('a.py', 'import os');
  assert.equal(open('A').state.view.scroll, 80);
  assert.equal(b.files.has('a.py'), false);
  chooseChat('test-session', 'B');
  turns().push({ scene: 'B', prompt: 'hello' });
  b.signal();
  chooseChat('another-session', 'A');
  assert.equal(turns().length, 0);
  chooseChat('test-session', 'A');
  assert.equal(directory(), 'B');
  b.reset();
  assert.equal(turns().length, 1);
  assert.ok(unloading());
  a.reset();
  assert.equal(unloading(), false);
  assert.deepEqual(a.files, base);
});

test('Agent approval follows only the authored scene script versions across reloads', () => {
  const project = open('agent-scripts');
  const effect = 'scene/scripts/visual.js',
    style = 'scene/ui/panel.css';
  project.apply(
    new Map([
      [effect, 'export function initialize() {}'],
      [style, '.panel {}'],
      ['data.js', 'other'],
    ]),
    'agent',
  );
  const current = open(project.id);
  const { approved } = current.state;
  assert.deepEqual([...approved.keys()], [effect, style]);
  current.write(effect, 'export function initialize(scene) {}', 'agent');
  assert.equal(approved.get(effect), current.files.get(effect));
  current.write(style, '/* edited */', 'editor');
  assert.ok(!approved.has(style));
  assert.ok(approved.has(effect));
  current.write(effect, '/* downloaded */', 'external');
  assert.equal(approved.size, 0);
  current.reset();
});

test('Built-in downloads are clean and edited projects warn until all changes are reverted', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else delete globalThis.indexedDB;
  });
  const studio = open('studio-test', new Map());
  const path = 'actions/recommended/demo/motion.json';
  studio.write(path, '{}', 'runtime');
  assert.equal(unloading(), false);
  const reopened = open('studio-test', new Map());
  assert.equal(reopened.files.get(path), '{}');
  reopened.write(path, '{"duration":1}', 'agent');
  assert.ok(unloading());
  const other = open('another-example');
  other.write('src/script.py', 'print(2)', 'editor');
  reopened.reset();
  assert.equal(reopened.files.has(path), false);
  assert.ok(unloading());
  other.write('src/script.py', 'print(1)', 'editor');
  assert.equal(unloading(), false);
  reopened.write(path, '{}', 'runtime');
  reopened.move(path);
  assert.ok(unloading());
  reopened.reset();
  assert.equal(unloading(), false);
});

test('Empty sessions follow the current scene until their first turn', () => {
  chooseChat('draft', 'B01_feedback');
  const draft = turns();
  chooseChat('draft', 'D01_motion_generation');
  assert.equal(turns(), draft);
  assert.equal(directory(), 'D01_motion_generation');
  draft.push({ directory: directory(), prompt: 'wave' });
  chooseChat('draft', 'B02_joints');
  assert.equal(directory(), 'D01_motion_generation');
  chooseChat('another-draft', 'B01_feedback');
  chooseChat('another-draft', 'B02_joints');
  assert.equal(directory(), 'B02_joints');
});

test('Attachments keep original bytes, avoid overwrites and reset with the example', async () => {
  const project = open('attachments');
  const controller = new AbortController();
  const image = new Uint8Array([137, 80, 78, 71, 0]);
  const file = new File([image], 'shape.png', { type: 'image/png' });
  const note = new File(['中文'], 'note.txt');
  project.write('tmp/attachments/shape.png', 'existing');
  const paths = await importAttachments(project, [file, note, file], controller.signal);
  assert.deepEqual(paths, ['tmp/attachments/shape-2.png', 'tmp/attachments/note.txt', 'tmp/attachments/shape-3.png']);
  assert.equal(project.files.get('tmp/attachments/shape.png'), 'existing');
  assert.deepEqual(project.files.get(paths[0]), image);
  assert.equal(project.files.get(paths[1]), '中文');
  const raw = new File([image], 'untyped', { type: 'image/png' });
  const clip = new File([image], 'clip.mp4', { type: 'video/mp4' });
  const extra = await importAttachments(project, [raw, clip], controller.signal);
  assert.deepEqual(extra, ['tmp/attachments/untyped', 'tmp/attachments/clip.mp4']);
  for (const path of extra) assert.deepEqual(project.files.get(path), image);
  controller.abort();
  await assert.rejects(importAttachments(project, [note], controller.signal), { name: 'AbortError' });
  assert.equal(project.files.has('tmp/attachments/note-2.txt'), false);
  project.reset();
  assert.deepEqual(project.files, base);
});

test('Moves preserve nested and binary files, invalid edits leave the workspace intact', () => {
  const project = open('C');
  const image = new Uint8Array([0, 1, 2]);
  project.write('src/data/image', image);
  project.move('src', 'lib');
  assert.equal(project.files.get('lib/data/image'), image);
  assert.throws(() => project.write('lib', 'file'));
  assert.throws(() => project.write('../file', ''));
  assert.throws(() => project.write(mainFile, '{}'));
  assert.throws(() => project.move(mainFile));
  project.move('lib', 'src');
  project.move('src/data');
  assert.deepEqual(project.files, base);
  assert.equal(unloading(), false);
});

test('Notebooks can move, disappear, reopen and reset like other project files', () => {
  const source = JSON.stringify({
    nbformat: 4,
    metadata: {},
    cells: [{ cell_type: 'code', source: ['print(1)'] }],
  });
  const original = new Map([[mainFile, source]]);
  const project = open('books', original);
  assert.equal(project.book, mainFile);
  assert.equal(parseDocument(source).cells[0].source, 'print(1)');
  project.move(mainFile, 'labs/example.ipynb');
  project.move('labs', 'src');
  assert.equal(project.book, 'src/example.ipynb');
  project.write('next.ipynb', source);
  project.selectBook('next.ipynb');
  assert.equal(project.book, 'next.ipynb');
  project.move('next.ipynb');
  assert.equal(project.book, 'src/example.ipynb');
  project.move('src');
  const reopened = open('books', original);
  assert.equal(reopened.book, undefined);
  assert.equal(reopened.files.size, 0);
  reopened.write(mainFile, null);
  reopened.write(mainFile + '/test.py', 'print(1)');
  reopened.reset();
  assert.equal(reopened.book, mainFile);
  assert.deepEqual(reopened.files, original);
  assert.equal(unloading(), false);
});

test('Suggested names handle compound extensions, dotfiles and implicit directories', () => {
  const project = open(
    'suggestions',
    new Map([
      ['src/main.py', ''],
      ['src/main-2.py/a.txt', ''],
      ['src/.env', ''],
      ['v1.1/data.tar.gz', ''],
    ]),
  );
  assert.equal(uniquePath('src/main.py', project.occupied), 'src/main-3.py');
  assert.equal(uniquePath('src/.env', project.occupied), 'src/.env-2');
  assert.equal(uniquePath('v1.1/data.tar.gz', project.occupied), 'v1.1/data.tar-2.gz');
  assert.equal(uniquePath('v1.1/data', project.occupied), 'v1.1/data');
});

test('Output tracks its source when switching, moving and deleting notebook files', () => {
  const source = JSON.stringify({ cells: [{ cell_type: 'code', id: 'same', source: '' }] });
  const project = open(
    'output',
    new Map([
      [mainFile, source],
      ['other.ipynb', source],
    ]),
  );
  const execution = createExecution(project, assert.fail);
  execution.begin('user');
  project.selectBook('other.ipynb');
  const message = { cell: 'same', kind: 'stream', content: { text: 'result' } };
  execution.receive(message);
  assert.equal(execution.log[0].path, mainFile);
  project.move(mainFile, 'src/file.ipynb');
  project.move('src', 'lib');
  execution.receive(message);
  execution.finish(true);
  assert.deepEqual(
    execution.log.map((item) => item.path),
    ['lib/file.ipynb', 'lib/file.ipynb'],
  );
  project.move('lib');
  assert(execution.log.every((item) => !item.path));
  project.reset();
});

test('Implicit folders cannot be overwritten or merged by a rename', () => {
  const project = open('names');
  project.write('other/data.py', '1');
  const before = new Map(project.files);
  assert(project.occupied('src'));
  assert.throws(() => project.move('other', 'src'));
  assert.throws(() => project.move('other', 'other/sub'));
  assert.throws(() => project.move('other/data.py', 'src/script.py'));
  assert.throws(() => project.move('other/data.py', 'src/script.py/nested'));
  assert.deepEqual(project.files, before);
  project.reset();
});

test('Kernel and agent changes can remove the original notebook without recreating it', () => {
  const source = JSON.stringify({ metadata: {}, cells: [] });
  const project = open('changes', new Map([[mainFile, source]]));
  const execution = createExecution(project, assert.fail);
  beginChanges();
  project.move(mainFile, 'edited.ipynb', 'agent');
  const diff = finishChanges();
  assert.equal(diff.get('/workspace/changes/edited.ipynb').from, mainFile);
  assert.equal(diff.get('/workspace/changes/' + mainFile).after, undefined);
  project.reset();
  assert.equal(project.book, mainFile);
  execution.begin('user');
  execution.receive({ type: 'files', changes: new Map([[mainFile, undefined]]) });
  execution.finish(true);
  assert(!project.files.has(mainFile));
  assert.equal(project.book, undefined);
  project.reset();
});

test('A tool turn records Python writes and preserves concurrent human edits', async () => {
  const project = open('D');
  const alerts = [];
  const execution = createExecution(project, (message) => alerts.push(message));
  beginChanges();
  project.write('model.py', 'first', 'agent');
  const { done, changes } = execution.begin('agent', 'model.py');
  assert.equal(changes.get('model.py'), 'first');
  project.write('model.py', 'manual', 'editor');
  execution.receive({
    type: 'files',
    changes: new Map([
      ['model.py', 'stale'],
      ['result.txt', 'ok'],
    ]),
  });
  execution.receive({ kind: 'stream', content: { text: 'hello' } });
  execution.finish(true);
  assert.equal((await done).output, 'hello');
  assert.equal(alerts.length, 1);
  const diff = finishChanges();
  assert.equal(diff.get('/workspace/D/result.txt').after, 'ok');
  assert.equal(project.files.get('model.py'), 'manual');
  assert.equal(project.files.get('result.txt'), 'ok');
  beginChanges();
  project.write('result.txt', 'temp', 'agent');
  project.write('result.txt', 'ok', 'agent');
  assert.equal(finishChanges().size, 0);
  project.reset();
  assert.deepEqual(project.files, base);
  assert.equal(unloading(), false);
});

test('Starting chat does not statically import other examples’ pages and notebooks', async (t) => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { deps, dynamicDeps } = await server.transformRequest('/src/create/tree.js', { ssr: true });
  const documents = /\/(?:sdk\.md|home_(?:en|zh)\.html|notebook\.ipynb)\?raw$/;
  assert.deepEqual(
    deps.filter((path) => documents.test(path)),
    [],
  );
  assert.ok(!dynamicDeps.some((path) => path.includes('/.agents/')));
  for (const path of ['index.md', 'sdk.md', 'runtime.md', 'formats/notebook.md'])
    assert.ok(dynamicDeps.includes('/src/create/docs/' + path + '?raw'), path);
  assert.ok(dynamicDeps.includes('/src/sdk/index.jsonl?raw'));
  for (const file of [
    'A04_parcel_ramps/ui/home_en.html',
    'B01_feedback/notebooks/zh/notebook.ipynb',
    'D01_motion_generation/ui/home_en.html',
  ]) {
    assert.ok(dynamicDeps.includes('/src/scenes/' + file + '?raw'), file);
  }
});

test('D01 loads the full performance skill without unrelated Notebook instructions', async (t) => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { selectSkills } = await server.ssrLoadModule('/src/create/skills.js');
  const studio = 'D01_motion_generation';
  const loaded = selectSkills([], { video: false });
  assert.deepEqual(
    loaded.map((s) => s.id),
    ['motion'],
  );
  const [motion] = loaded;
  assert.deepEqual(
    selectSkills([], { video: true }).map((s) => s.id),
    ['motion'],
  );
  assert.match(motion.text, /projected_hands/);
  const video = motion.render(new Set(['video'])),
    studioText = motion.render(new Set(['studio']));
  assert.match(video, /projected_hands/);
  assert.doesNotMatch(video, /check_sync\(motion/);
  assert.match(studioText, /check_sync\(motion/);
  assert.doesNotMatch(studioText, /## D03/);
  for (const file of ['motion-design.md', 'robot.md']) {
    assert.ok(motion.text.includes(readFileSync('src/scenes/' + studio + '/' + file, 'utf8')), file);
  }
  assert.match(motion.text, /check_sync\(motion, robot, contacts\)/);
  assert.ok(selectSkills(['vision'], { video: false }).some((s) => s.id === 'vision'));
  assert.deepEqual(selectSkills([]), []);
  assert.match(selectSkills(['rua'])[0].text, /RUA\(instance=robot_id\)/);
  assert.ok(selectSkills(['motion']).includes(motion));
});

test('Every bundled notebook keeps its private modules separate from the runtime', async (t) => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { createProject, projectSources } = await server.ssrLoadModule('/src/workspace/project.js');
  const sample = createProject({
    entry: { id: 'test', config: { home: 'scene/ui/home_{lang}.html', objects: 'scene/models/objects.xml' } },
    homes: { zh: '<h1>测试</h1>', en: '<h1>Test</h1>' },
    notebook: { metadata: { metalbrew: { id: 'test' } }, cells: [] },
    resources: new Map([['scene/models/objects.xml', '<worldbody><body name="custom"/></worldbody>']]),
    sources: [['tasks/geometry.py', 'def center(x, y): return (x + y) / 2']],
  });
  assert.match(sample.files.get('scene/models/objects.xml'), /name="custom"/);
  assert(sample.files.has('tasks/geometry.py'));
  for (const name of readdirSync('src/scenes')) {
    const dir = 'src/scenes/' + name + '/';
    if (!existsSync(dir + 'playground.json') || !existsSync(dir + 'ui/home_zh.html')) continue;
    const { sources } = await projectSources({ id: name });
    for (const [path, source] of sources) assert.equal(source, readFileSync(dir + path, 'utf8'));
    if (!existsSync(dir + 'notebooks/zh/notebook.ipynb')) continue;
    for (const lang of ['zh', 'en']) {
      const notebook = JSON.parse(readFileSync(dir + 'notebooks/' + lang + '/notebook.ipynb', 'utf8'));
      const config = JSON.parse(readFileSync(dir + 'playground.json', 'utf8'));
      const homes = Object.fromEntries(
        ['zh', 'en'].map((key) => [key, readFileSync(dir + 'ui/home_' + key + '.html', 'utf8')]),
      );
      const intro = homes[lang];
      const { files } = createProject({ entry: { id: name, config }, homes, sources, notebook });
      for (const key of ['zh', 'en']) assert.equal(files.get('scene/ui/home_' + key + '.html'), homes[key]);
      assert.equal(files.get(config.objects).trim(), '<mujoco>\n  <worldbody/>\n</mujoco>');
      assert.deepEqual(JSON.parse(files.get('playground.json')), config);
      assert.ok(intro.includes(`href="#file/${mainFile}"`), name + ' ' + lang);
      for (const [, attrs, body] of intro.matchAll(/<a\b([^>]*href="#chat"[^>]*)>([\s\S]*?)<\/a>/g)) {
        const draft = attrs.match(/data-prompt="([^"]*)"/)?.[1] ?? body.replace(/<[^>]+>/g, '');
        assert.ok(draft.trim(), name + ' ' + lang + ' empty chat draft');
      }
      const book = parseDocument(files.get(mainFile));
      assert.equal(book.metadata.metalbrew.id, name);
      if (/^B\d\d_/.test(name) || name === 'C01_tag_pick') {
        const code = book.cells.filter((cell) => cell.cell_type === 'code');
        assert.equal(code[0].metadata.metalbrew?.collapsed, true, name);
        assert(!code[1].metadata.metalbrew?.collapsed, name);
        if (config.robots?.length > 1) {
          const [sim, real] = code[0].source.split('else:');
          for (const [index, { id }] of config.robots.entries()) {
            assert(sim.includes('Robot(instance="' + id + '")'), name);
            assert(real.includes('Robot(instance="R' + (index + 1) + '")'), name);
          }
          const program = code.map((cell) => cell.source).join('\n');
          assert.match(program, /if __SIM__:\s+from metalbrew import scene\b/, name);
          assert.match(program, /scene\.run\([\s\S]*else:\s+\w+\.run\(/, name);
        } else {
          assert.match(code[0].source, /^from metalbrew import robot$/m, name);
        }
        for (const cell of code) {
          assert.doesNotMatch(cell.source, /#\s*@(param|title)\b|\brobot\.init\(/, cell.id);
        }
      }
      const paths = [...files.keys()];
      assert(!paths.some((path) => path.startsWith('scene/') && /\.(py|ipynb)$/.test(path)));
      for (const [path] of sources) assert(files.has(path));
      for (const text of [...files.values(), ...book.cells.map((cell) => cell.source)]) {
        for (const [, module] of text.matchAll(/^\s*(?:from|import) (metalbrew(?:_sdk(?:\.\w+)*)?)\b/gm)) {
          const file = 'src/sdk/' + module.replaceAll('.', '/');
          assert(existsSync(file + '.py') || existsSync(file + '/__init__.py'), name + ' ' + module);
        }
        for (const [, module] of text.matchAll(/^\s*(?:from|import) (metalbrew_playground(?:\.\w+)*)\b/gm)) {
          if (module === 'metalbrew_playground') continue;
          const file = 'tasks/' + module.replaceAll('.', '/');
          assert(
            files.has(file + '.py') || paths.some((path) => path.startsWith(file + '/')),
            name + ' ' + file,
          );
        }
      }
    }
  }
});

test('REAL approval covers one execution on one device and cannot survive revocation', async () => {
  const device = { id: 'R1', info: { id: 'mock' } };
  let approvals = 0,
    stops = 0,
    resolve,
    signal;
  const permission = createPermission(
    (id, code, request, abort) => {
      assert.equal(id, 'R1 · mock');
      assert.equal(code, 'test');
      signal = abort;
      approvals++;
      return new Promise((done) => {
        resolve = done;
      });
    },
    () => stops++,
  );
  assert.equal(permission.mode, 'ask');
  permission.begin('agent', 'test', device);
  const denied = permission.acquire(device);
  resolve(false);
  assert.equal(await denied, false);
  assert.equal(await permission.acquire(device), false);
  assert.equal(approvals, 1);
  permission.begin('agent', 'test', device);
  const agreed = permission.acquire(device);
  resolve(true);
  assert.equal(await agreed, true);
  assert.equal(await permission.acquire(device), true);
  assert.equal(await permission.acquire({ ...device }), false);
  assert.equal(approvals, 2);
  permission.begin('agent', 'test', device);
  const stale = permission.acquire(device);
  permission.revoke();
  assert(signal.aborted);
  resolve(true);
  assert.equal(await stale, false);
  assert.equal(permission.allowed(device), false);
  assert.equal(stops, 1);
  permission.set('full');
  permission.begin('agent', 'test', device);
  assert.equal(await permission.acquire(device), true);
  permission.end();
  assert.equal(await permission.acquire(device), false);
  permission.revoke();
  assert.equal(permission.mode, 'ask');
  permission.begin('user', 'manual', device);
  assert.equal(await permission.acquire(device), true);
  assert.equal(approvals, 3);
});

test('Browser shell supports pipelines and treats SDK mounts as read-only', async (t) => {
  let result;
  globalThis.self = {
    postMessage(message) {
      result = message;
    },
  };
  t.after(() => {
    delete globalThis.self;
  });
  await import('../../src/create/shell-worker.js');
  const cwd = '/workspace/example';
  const entries = new Map([
    [cwd + '/notes.txt', 'hello'],
    ['/sdk/reference.py', 'unchanged'],
  ]);
  const run = async (command) => {
    result = undefined;
    await self.onmessage({ data: { entries, cwd, command } });
    return result;
  };
  const valid = await run('cat notes.txt | tr a-z A-Z > out.txt; cat /sdk/reference.py');
  assert.equal(valid.exitCode, 0);
  assert.equal(valid.stdout, 'unchanged');
  assert.equal(valid.entries.get(cwd + '/out.txt'), 'HELLO');
  const invalid = await run('echo changed > /sdk/reference.py; cat /sdk/reference.py');
  assert.match(invalid.error || invalid.stderr, /Read-only mount/);
  assert.equal((await run('cat /sdk/reference.py')).stdout, 'unchanged');
});

test('Only the latest turn can undo all workspace changes across projects including subsequent manual edits', async () => {
  const { undoChanges } = await import('../../src/workspace/store.js');
  const a = open('undo_a'),
    b = open('undo_b');
  const resolve = (id) => (id === a.id ? a : b);
  beginChanges();
  a.write('prior.py', 'before', 'agent');
  const stale = finishChanges();
  beginChanges();
  a.move('src', 'new', 'agent');
  b.write('image.png', new Uint8Array([1, 2, 3]), 'agent');
  const diff = finishChanges();
  a.write('prior.py', 'after', 'editor');
  b.write('user.txt', 'manual');
  await assert.rejects(undoChanges(stale, resolve, () => true));
  await assert.rejects(undoChanges(diff, resolve, () => false));
  await undoChanges(diff, resolve, () => true);
  assert.equal(a.files.get('prior.py'), 'before');
  assert.equal(a.files.get('src/script.py'), 'print(1)');
  assert(!a.files.has('new/script.py'));
  assert.deepEqual(b.files, base);
  await assert.rejects(undoChanges(diff, resolve, () => true));
  a.reset();
});

test('Cancelled worker cannot write into a new turn. Multiple MIME variants represent one rich output.', async () => {
  const project = open('cancelled');
  const execution = createExecution(project, assert.fail);
  const { done } = execution.begin('agent');
  for (let i = 0; i < 2; i++)
    execution.receive({
      kind: 'display_data',
      content: {
        data: { 'image/png': 'data', 'image/jpeg': 'alternative' },
        metadata: { 'image/png': { frameSize: [1920, 1080] } },
      },
    });
  execution.cancel();
  execution.receive({ type: 'files', changes: new Map([['late.txt', 'late']]) });
  execution.finish(true);
  const result = await done;
  assert.equal(result.success, false);
  assert.equal(result.framesForChat.length, 2);
  assert.deepEqual(result.framesForChat[0].frameSize, [1920, 1080]);
  assert(!project.files.has('late.txt'));
  const next = execution.begin('agent');
  assert(next.changes.has('late.txt'));
  assert.equal(next.changes.get('late.txt'), undefined);
  execution.finish(true);
});

test('Diff summary counts notebook source, moved files and ordinary text without counting binary bytes', () => {
  const book = (source) => JSON.stringify({ cells: [{ id: 'x', cell_type: 'code', source }] });
  const project = open(
    'diff',
    new Map([
      ['script.py', 'a\nb\n'],
      [mainFile, book('x\ny')],
      ['old', 'delete me'],
    ]),
  );
  beginChanges();
  project.move('script.py', 'renamed.py');
  project.write('renamed.py', 'a\nb\nc\n');
  project.write(mainFile, book(['x\n', 'z\n', 'w']));
  project.write('old', undefined);
  project.write('frame.png', new Uint8Array([0, 1, 2]));
  const diff = finishChanges();
  const { added, removed, files } = changeSummary(diff);
  assert.deepEqual([added, removed, files.length], [3, 2, 4]);
  assert.equal(files.find((file) => file.path === mainFile).target, 'x');
  assert.equal(files.find((file) => file.path === 'frame.png').binary, true);
  assert.equal(diff.size, 5);
  const invalid = changeSummary(new Map([['/workspace/diff/invalid.ipynb', { after: 'not a notebook' }]]));
  assert.equal(invalid.added, 1);
});

test('RUA hardware access is scoped to a single dedicated operation and device', async () => {
  let stopped = false;
  const device = {};
  const access = createPermission(
    () => assert.fail('No per-command prompt'),
    () => {
      stopped = true;
    },
    'full',
  );
  access.begin('rua', '', device);
  assert.equal(await access.acquire({}), false);
  assert.equal(await access.acquire(device), true);
  assert.equal(access.allowed(device), true);
  const signal = access.signal;
  access.revoke();
  assert(signal.aborted && stopped);
  assert.equal(access.allowed(device), false);
  assert.equal(await access.acquire(device), false);
  assert.equal(access.mode, 'full');
});

test('Robot calls do not consume Notebook file synchronization or include workspace output', async () => {
  const project = open('R');
  const execution = createExecution(project, assert.fail);
  project.write('control.py', 'print(1)');
  const { done } = execution.begin('rua', 'RUA');
  execution.finish(true, undefined, { json: '{}' });
  assert.deepEqual((await done).reply, { json: '{}' });
  assert.equal(execution.begin('agent').changes.get('control.py'), 'print(1)');
  execution.finish(true);
  project.reset();
});

test('Worker scripts preserve pending Python edits and stream panel output to the owning run only', async () => {
  const project = open('J');
  const execution = createExecution(project, assert.fail);
  project.write('config.py', 'value = 7');
  const events = [];
  const job = execution.begin('user', 'panel.html', {
    javascript: true,
    onOutput: (item) => events.push(item),
  });
  assert.equal(job.changes, undefined);
  execution.receive({ content: { text: 'sample' } });
  execution.receive({ type: 'files', changes: new Map([['data/pose.json', '{}']]) });
  execution.finish(true, undefined, { n: 1 });
  const result = await job.done;
  assert.deepEqual(result.result, { n: 1 });
  assert.equal(result.output, 'sample');
  const next = execution.begin('user', 'panel.html', { onOutput: (item) => events.push(item) });
  assert.equal(next.changes.get('config.py'), 'value = 7');
  assert.equal(next.changes.get('data/pose.json'), '{}');
  execution.receive({ content: { data: { 'image/jpeg': 'abc' } } });
  execution.finish(true);
  execution.begin('user', 'other.py');
  execution.receive({ content: { text: 'other' } });
  execution.finish(true);
  assert.equal(events.length, 2);
  assert.equal(events[1].frame.data, 'abc');
  const conflicting = execution.begin('user', 'job.js', { javascript: true });
  project.write('data/pose.json', 'edit');
  execution.receive({
    type: 'files',
    changes: new Map([
      ['data/pose.json', 'new'],
      ['data/pose.jpg', new Uint8Array(2)],
    ]),
  });
  execution.finish(true);
  assert.equal((await conflicting.done).success, false);
  assert.equal(project.files.has('data/pose.jpg'), false);
  assert.equal(project.files.get('data/pose.json'), 'edit');
  execution.dispose();
  project.reset();
});
