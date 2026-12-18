import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'vite';
import { mainFile, openWorkspace, parseDocument } from '../../src/create/workspace.js';
import { importAttachments } from '../../src/create/attachments.js';
import { createExecution } from '../../src/create/session.js';

const base = new Map([['src/script.py', 'print(1)']]);
const open = id => openWorkspace(id, base);
const unloading = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

test('Only changed examples retain editor state. Chat spans examples and reset clears it.', () => {
  globalThis.window = new EventTarget();
  globalThis.document = { querySelectorAll: () => [] };
  const a = open('A'), b = open('B');
  a.state.view.scroll = 80;
  assert.equal(open('A').state.view.scroll, undefined);
  a.write('a.py', 'import os');
  assert.equal(open('A').state.view.scroll, 80);
  assert.equal(b.files.has('a.py'), false);
  b.state.chat.push({ scene: 'B', prompt: 'hello' });
  b.signal();
  assert.equal(open('A').state.chat.length, 1);
  b.reset();
  assert.equal(a.state.chat.length, 0);
  assert.ok(unloading());
  a.reset();
  assert.equal(unloading(), false);
  assert.deepEqual(a.files, base);
});

test('Attachments keep original bytes, avoid overwrites and reset with the example', async () => {
  const project = open('attachments');
  const controller = new AbortController();
  const image = new Uint8Array([137, 80, 78, 71, 0]);
  const file = new File([image], 'shape.png', { type: 'image/png' });
  const note = new File(['中文'], 'note.txt');
  project.write('attachments/shape.png', 'existing');
  const { paths, images } = await importAttachments(project, [{ file }, { file: note }, { file }], controller.signal);
  assert.deepEqual(paths, ['attachments/shape-2.png', 'attachments/note.txt', 'attachments/shape-3.png']);
  assert.equal(project.files.get('attachments/shape.png'), 'existing');
  assert.deepEqual(project.files.get(paths[0]), image);
  assert.equal(project.files.get(paths[1]), '中文');
  assert.deepEqual(images.map(part => part.type), ['text', 'image', 'text', 'image']);
  controller.abort();
  await assert.rejects(importAttachments(project, [{ file: note }], controller.signal), { name: 'AbortError' });
  assert.equal(project.files.has('attachments/note-2.txt'), false);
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

test('A tool turn can undo Python writes, but keeps subsequent human changes', async () => {
  const project = open('D');
  const alerts = [];
  const execution = createExecution(project, message => alerts.push(message));
  project.begin();
  project.write('model.py', 'first', 'agent');
  const { done, changes } = execution.begin('agent', 'model.py');
  assert.equal(changes.get('model.py'), 'first');
  project.write('model.py', 'manual', 'editor');
  execution.receive({ type: 'files', changes: new Map([['model.py', 'stale'], ['result.txt', 'ok']]) });
  execution.receive({ kind: 'stream', content: { text: 'hello' } });
  execution.finish(true);
  assert.equal((await done).output, 'hello');
  assert.equal(alerts.length, 1);
  const diff = project.finish();
  assert.deepEqual(project.undo(diff), ['model.py']);
  assert.equal(project.files.get('model.py'), 'manual');
  assert.equal(project.files.get('result.txt'), 'ok');
  project.write('model.py', 'first');
  assert.deepEqual(project.undo(diff), []);
  assert.deepEqual(project.files, base);
  assert.equal(unloading(), false);
});

test('Every bundled notebook has its private files and statically imported helpers', async t => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  const { createProject } = await server.ssrLoadModule('/src/create/project.js');
  const sample = createProject({
    notebook: { metadata: { metalbrew: { id: 'test' } }, cells: [] },
    pythonModules: { 'metalbrew_playground.scenes.test.geometry': 'def center(x, y): return (x + y) / 2' },
  });
  assert(sample.files.has('metalbrew_playground/scenes/test/geometry.py'));
  for (const name of readdirSync('src/scenes')) {
    const dir = 'src/scenes/' + name + '/';
    if (!existsSync(dir + 'zh/notebook.ipynb')) continue;
    const pythonModules = Object.fromEntries(readdirSync(dir).filter(path => path.endsWith('.py')).map(path => [
      'metalbrew_playground.scenes.' + name + '.' + path.slice(0, -3), readFileSync(dir + path, 'utf8'),
    ]));
    for (const lang of ['zh', 'en']) {
      const notebook = JSON.parse(readFileSync(dir + lang + '/notebook.ipynb', 'utf8'));
      const { files } = createProject({ pythonModules, notebook });
      const book = parseDocument(files.get(mainFile));
      assert.equal(book.metadata.metalbrew.id, name);
      if (/^B\d\d_/.test(name) || name === 'C01_tag_pick') {
        const code = book.cells.filter(cell => cell.cell_type === 'code');
        assert.equal(code[0].metadata.metalbrew?.collapsed, true, name);
        assert(!code[1].metadata.metalbrew?.collapsed, name);
        assert.match(code[0].source, /^from metalbrew_sdk\.robot import Robot$/m, name);
        for (const cell of code) {
          assert.doesNotMatch(cell.source, /#\s*@(param|title)\b|\bawait\b|\brobot\.init\(/, cell.id);
        }
      }
      const paths = [...files.keys()];
      assert(!paths.some(path => path.startsWith('metalbrew_sdk') || path.includes('/notebook/')));
      for (const key of Object.keys(pythonModules)) assert(files.has(key.replaceAll('.', '/') + '.py'));
      for (const text of [...files.values(), ...book.cells.map(cell => cell.source)]) {
        assert.doesNotMatch(text, /^\s*(?:from|import) metalbrew\b/m);
        for (const [, module] of text.matchAll(/^\s*(?:from|import) (metalbrew_sdk(?:\.\w+)*)\b/gm)) {
          const file = 'src/python/' + module.replaceAll('.', '/');
          assert(existsSync(file + '.py') || existsSync(file + '/__init__.py'), name + ' ' + module);
        }
        for (const [, module] of text.matchAll(/^\s*(?:from|import) (metalbrew_playground(?:\.\w+)*)\b/gm)) {
          const file = module.replaceAll('.', '/');
          assert(files.has(file + '.py') || paths.some(path => path.startsWith(file + '/')), name + ' ' + file);
        }
      }
    }
  }
});
