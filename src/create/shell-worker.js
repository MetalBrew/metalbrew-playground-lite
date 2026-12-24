import { Buffer } from 'buffer/index.js';
import { zip, unzip } from './zip-commands.js';
import { Bash, defineCommand, InMemoryFs } from 'just-bash/browser';
import { fileChanges, fileContent } from '../workspace/filesystem.js';

self.Buffer = Buffer;
const fs = new InMemoryFs();
const protectedMount = /^\/(sdk|docs|assets|skills|examples)(?:\/|$)/;
const destination = new Set(['cp', 'mv', 'link', 'symlink']);
const writes = new Set([
  'writeFile',
  'appendFile',
  'mkdir',
  'createExclusive',
  'rm',
  'chmod',
  'utimes',
  'mv',
  'link',
]);
let dirty = false;
const commandFs = new Proxy(fs, {
  get(target, key) {
    const method = target[key];
    if (typeof method !== 'function') return method;
    if (!writes.has(key) && !destination.has(key)) return method.bind(target);
    return async (...args) => {
      const check = (path) => {
        const resolved = target.resolvePath('/', path);
        if (protectedMount.test(resolved)) throw Error('Read-only mount: ' + path);
        if (resolved === '/' || /^\/workspace(?:\/|$)/.test(resolved)) dirty = true;
      };
      if (writes.has(key)) check(args[0]);
      if (destination.has(key)) check(args[1]);
      return method.apply(target, args);
    };
  },
});
let initial = new Map();
async function sync(changes) {
  for (const [path, value] of changes) {
    const old = initial.get(path);
    if (value === undefined || (old !== undefined && (old === null) !== (value === null))) {
      await fs.rm(path, { recursive: true, force: true });
    }
    if (value === undefined) {
      initial.delete(path);
      continue;
    }
    await fs.mkdir(value === null ? path : path.slice(0, path.lastIndexOf('/')), { recursive: true });
    if (value !== null) await fs.writeFile(path, value);
    if (path.startsWith('/workspace/')) initial.set(path, value);
  }
}
async function snapshot() {
  if (!dirty) return new Map();
  dirty = false;
  const files = new Map();
  for (const path of fs.getAllPaths()) {
    if (!path.startsWith('/workspace/')) continue;
    const stat = await fs.lstat(path);
    if (stat.isSymbolicLink) throw Error('Project symlinks are unsupported');
    if (stat.isFile) files.set(path, fileContent(await fs.readFileBuffer(path)));
    else if (initial.get(path) === null || (path.split('/').length > 3 && !(await fs.readdir(path)).length))
      files.set(path, null);
  }
  const changes = fileChanges(initial, files);
  initial = files;
  return changes;
}
async function python(args, ctx) {
  const source =
    args[0] === '-c'
      ? args[1]
      : args.length && args[0] !== '-'
        ? await fs.readFile(fs.resolvePath(ctx.cwd, args[0]), 'utf8')
        : ctx.stdin;
  const { promise, resolve } = Promise.withResolvers();
  self.onmessage = (event) => resolve(event.data);
  self.postMessage({ source, entries: await snapshot(), python: true });
  const { success, stdout, stderr, changes } = await promise;
  await sync(changes);
  return { exitCode: success ? 0 : 1, stdout, stderr };
}
function readDocument(path) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
      port1.close();
      if (data.error) reject(Error(data.error));
      else resolve(data.text);
    };
    self.postMessage({ read: path }, [port2]);
  });
}
self.onmessage = async ({ data: { entries, documents = [], cwd, command } }) => {
  try {
    for (const path of documents) fs.writeFileLazy(path, () => readDocument(path));
    await sync(entries);
    await fs.mkdir(cwd, { recursive: true });
    const customCommands = Object.entries({ python, python3: python, zip, unzip }).map(([name, run]) =>
      defineCommand(name, run),
    );
    const bash = new Bash({ fs: commandFs, cwd, customCommands });
    const { exitCode, stdout, stderr } = await bash.exec(command);
    self.postMessage({
      exitCode,
      stdout: stdout.slice(-16000),
      stderr: stderr.slice(-4000),
      entries: await snapshot(),
    });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
