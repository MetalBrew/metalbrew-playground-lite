import { Bash, defineCommand, InMemoryFs } from 'just-bash/browser';
import { fileContent } from './filesystem.js';

const fs = new InMemoryFs();
// Commands may copy references into a project, but cannot modify the reference
// mounts, even transiently between two commands in the same pipeline.
const protectedMount = /^\/(sdk|docs|assets|skills|examples)(?:\/|$)/;
const destination = new Set(['cp', 'mv', 'link', 'symlink']);
const writes = new Set(['writeFile', 'appendFile', 'mkdir', 'createExclusive', 'rm', 'chmod', 'utimes', 'mv', 'link']);
const commandFs = new Proxy(fs, {
  get(target, key) {
    const method = target[key];
    if (typeof method !== 'function') return method;
    if (!writes.has(key) && !destination.has(key)) return method.bind(target);
    return async (...args) => {
      const check = path => {
        if (protectedMount.test(target.resolvePath('/', path))) throw Error('Read-only mount: ' + path);
      };
      if (writes.has(key)) check(args[0]);
      if (destination.has(key)) check(args[1]);
      return method.apply(target, args);
    };
  },
});
const mounted = /^\/(workspace|sdk|docs|assets|skills|examples)\//;
let initial;
async function sync(entries) {
  for (const path of initial?.keys() ?? []) if (!entries.has(path)) await fs.rm(path, { recursive: true, force: true });
  for (const [path, value] of entries) {
    await fs.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    if (value === null) await fs.mkdir(path, { recursive: true });
    else await fs.writeFile(path, value);
  }
  initial = entries;
}
async function snapshot() {
  const files = new Map();
  for (const path of fs.getAllPaths().filter(path => mounted.test(path))) {
    const stat = await fs.lstat(path);
    if (stat.isSymbolicLink) throw Error('Project symlinks are unsupported');
    if (stat.isFile) files.set(path, fileContent(await fs.readFileBuffer(path)));
    else if (initial.get(path) === null || (path.split('/').length > 3 && !(await fs.readdir(path)).length)) files.set(path, null);
  }
  return files;
}
async function python(args, ctx) {
  const source = args[0] === '-c' ? args[1] : args.length && args[0] !== '-' ?
    await fs.readFile(fs.resolvePath(ctx.cwd, args[0]), 'utf8') : ctx.stdin;
  const entries = await snapshot();
  self.postMessage({ source, entries, python: true });
  return new Promise(resolve => {
    self.onmessage = async ({ data }) => {
      initial = entries;
      try {
        await sync(data.entries);
        resolve({ exitCode: data.success ? 0 : 1, stdout: data.output || '', stderr: data.reason || '' });
      } catch (error) { resolve({ exitCode: 1, stdout: '', stderr: error.message }); }
    };
  });
}
self.onmessage = async ({ data: { entries, cwd, command } }) => {
  try {
    await sync(entries);
    await fs.mkdir(cwd, { recursive: true });
    const bash = new Bash({ fs: commandFs, cwd, customCommands: ['python', 'python3'].map(name => defineCommand(name, python)) });
    const { exitCode, stdout, stderr } = await bash.exec(command);
    self.postMessage({ exitCode, stdout: stdout.slice(-16000), stderr: stderr.slice(-4000), entries: await snapshot() });
  } catch (error) { self.postMessage({ error: error.message }); }
};
