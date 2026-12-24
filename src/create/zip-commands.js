import { pack, unpack } from '../../resources/workshop/archive.mjs';

const ok = (stdout = '') => ({ stdout, stderr: '', exitCode: 0 });

export async function zip(args, { fs, cwd }) {
  const recursive = args[0] === '-r';
  const [out, ...inputs] = recursive ? args.slice(1) : args;
  if (!inputs.length || out.startsWith('-')) throw Error('Usage: zip [-r] archive.zip path ...');
  const dest = fs.resolvePath(cwd, out);
  if (await fs.exists(dest)) throw Error('Already exists: ' + out);
  const files = new Map();
  const prefix = cwd === '/' ? '/' : cwd + '/';
  async function add(path) {
    if (path !== cwd && !path.startsWith(prefix)) throw Error('Select paths under the current directory');
    const stat = await fs.lstat(path);
    const name = path.slice(prefix.length);
    if (stat.isFile) files.set(name, await fs.readFileBuffer(path));
    else if (recursive && stat.isDirectory) {
      const children = await fs.readdir(path);
      if (!children.length && name) files.set(name, null);
      for (const child of children) await add(fs.resolvePath(path, child));
    } else throw Error('Use zip -r for directories. Symlinks are unsupported.');
  }
  for (const file of inputs) await add(fs.resolvePath(cwd, file));
  await fs.writeFile(dest, pack(files));
  return ok();
}

export async function unzip(args, { fs, cwd }) {
  const list = args[0] === '-l';
  const [file, flag, folder] = list ? args.slice(1) : args;
  if (!file || args.length !== (list ? 2 : flag ? 3 : 1) || (flag && flag !== '-d'))
    throw Error('Usage: unzip [-l] archive.zip [-d folder]');
  const entries = unpack(await fs.readFileBuffer(fs.resolvePath(cwd, file)));
  if (list) return ok(Object.keys(entries).join('\n') + '\n');
  const root = fs.resolvePath(cwd, folder ?? '.');
  for (const name of Object.keys(entries)) {
    if (!name.endsWith('/') && (await fs.exists(fs.resolvePath(root, name))))
      throw Error('Already exists: ' + name);
  }
  for (const [name, bytes] of Object.entries(entries)) {
    const path = fs.resolvePath(root, name);
    const directory = name.endsWith('/');
    await fs.mkdir(directory ? path : path.slice(0, path.lastIndexOf('/')), { recursive: true });
    if (!directory) await fs.writeFile(path, bytes);
  }
  return ok();
}
