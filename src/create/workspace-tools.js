import { z } from 'zod/mini';
import { viewImage } from '../workspace/observation.js';
import { patchCells } from './cells.js';
import { absolute as resolvePath, cwd, reference, target, tree, lazyFiles, resolveProject } from './tree.js';
import {
  isNotebook,
  parseDocument,
  normalizePath,
  download,
  downloadWorkspace,
  equal,
} from '../workspace/store.js';
import { extractFiles, packFiles } from '../workspace/zip.js';
import { shell } from './shell.js';
import { readIcon } from '../ui/icon-park.js';
import { models } from '../workspace/assets.js';

const path = z.string().check(z.minLength(1)),
  source = z.string(),
  index = z.int().check(z.nonnegative());

export async function workspaceTools(folder, media, signal, guard, writable, loadSkill) {
  const absolute = (path) => resolvePath(path, folder);
  const project = await resolveProject(folder);
  const seen = new Map([...project.files].map(([path, data]) => [absolute(path), data]));
  async function file(path) {
    const ref = await target(path, folder);
    guard();
    return ref;
  }
  async function read(path, enableSkill = false) {
    const key = absolute(path);
    if (media.has(key)) return media.get(key);
    if (key.startsWith('/assets/icons/')) return readIcon(key.slice('/assets/icons/'.length));
    if (models.has(key)) return models.get(key)();
    const skill = enableSkill && /^\/skills\/([^/]+)\/SKILL\.md$/.exec(key)?.[1];
    if (skill && reference.has(key)) {
      return loadSkill(skill);
    }
    if (reference.has(key)) return reference.get(key);
    if (lazyFiles.has(key)) return lazyFiles.get(key)();
    if (key.startsWith('/assets/models/')) throw Error('Unknown public model');
    const ref = await file(path);
    const value = ref.project.files.get(ref.path);
    if (value == null) throw Error('File missing: ' + key);
    seen.set(key, value);
    return value;
  }
  async function text(path) {
    const data = await read(path);
    if (typeof data !== 'string') throw Error('Binary file: ' + path);
    return data;
  }
  async function editable(path) {
    const ref = await file(path);
    writable(ref.project.id);
    if (!equal(seen.get(ref.key), ref.project.files.get(ref.path)))
      throw Error('Read latest file before editing: ' + path);
    return ref;
  }
  function write(ref, value, origin = 'agent') {
    writable(ref.project.id);
    if (!equal(seen.get(ref.key), ref.project.files.get(ref.path)))
      throw Error('Concurrent edit: ' + ref.key);
    ref.project.write(ref.path, value, origin);
    seen.set(ref.key, value);
    return ref.key;
  }
  async function entries(prefix, options) {
    if (prefix === '/media' || prefix.startsWith('/media/')) return media;
    const files = await tree(prefix, { ...options, folder });
    if (prefix.startsWith('/assets/icons')) {
      const index = await readIcon('index.txt');
      files.set('/assets/icons/index.txt', index);
      for (const row of index.split('\n')) files.set('/assets/icons/' + row.split(' ')[0] + '.svg', null);
    }
    for (const key of models.keys()) if (key.startsWith(prefix)) files.set(key, null);
    if (prefix === '/') for (const [key, value] of media) files.set(key, value);
    return files;
  }

  function register(action, ctx) {
    action(
      'core',
      'read_file',
      'Read text by character range, image (crop x,y,w,h in pixels), or .ipynb as cells (raw for JSON). Use list for a directory or query for literal search under path. / spans all mounts.',
      {
        path,
        list: z.optional(z.boolean()),
        query: z.optional(path),
        raw: z.optional(z.boolean()),
        offset: z.optional(index),
        length: z.optional(index.check(z.positive(), z.lte(30000))),
        crop: z.optional(z.array(index).check(z.length(4))),
        maxEdge: z.optional(index.check(z.positive())),
      },
      async ({ path, list, query, raw, offset = 0, length = 16000, maxEdge, crop }) => {
        if (list || query) {
          const key = path === '/' ? '/' : path === '.' ? cwd(folder) : absolute(path.replace(/\/$/, ''));
          const prefix = key === '/' ? key : key + '/';
          const rows = await entries(query ? key : prefix, { listOnly: !query });
          if (query) {
            const hits = [],
              needle = query.toLowerCase();
            for (const [file, data] of rows) {
              if ((file !== key && !file.startsWith(prefix)) || typeof data !== 'string') continue;
              for (const [i, line] of data.split('\n').entries()) {
                const match = line.toLowerCase().indexOf(needle);
                if (match < 0) continue;
                if (offset > 0) {
                  offset--;
                  continue;
                }
                const start = line.length <= 500 ? 0 : Math.max(0, match - 120);
                hits.push({ path: file, line: i + 1, text: line.slice(start, start + 500) });
                if (hits.length >= 50) return hits;
              }
            }
            return hits;
          }
          const files = [...rows.keys()].filter((key) => key.startsWith(prefix)).sort();
          return {
            total: files.length,
            files: files
              .slice(offset, offset + 160)
              .map((path) => ({ path, size: rows.get(path)?.length ?? null })),
          };
        }
        let data = await read(path, true);
        if (typeof data === 'string') {
          if (!raw && isNotebook(path))
            data = parseDocument(data)
              .cells.map(({ id, cell_type, source }) => JSON.stringify({ id, cell_type, source }))
              .join('\n');
          return {
            text: data.slice(offset, offset + length),
            total: data.length,
            next: offset + length < data.length ? offset + length : undefined,
          };
        }
        if (/\.(png|jpe?g|webp|gif)$/i.test(path))
          return maxEdge || crop ? viewImage(data, maxEdge ?? Infinity, crop) : { image: { data } };
        throw Error('Binary file: ' + path);
      },
    );
    action(
      'core',
      'write_file',
      'Create or replace a workspace file with UTF-8 source or copy from any readable path, including original images and videos from /media/index.jsonl. Set from to the media path and path to the workspace destination.',
      { path, source: z.optional(source), from: z.optional(path) },
      async ({ path, source, from }) => {
        if ((source != null) === !!from) throw Error('Specify source or from');
        const ref = await editable(path);
        return from ? write(ref, await read(from), 'external') : write(ref, source);
      },
    );
    action(
      'core',
      'patch_file',
      'Apply one atomic batch of unique text replacements or .ipynb cell operations by ID (zero-based index).',
      {
        path,
        edits: z.optional(z.array(z.object({ before: path, after: source })).check(z.minLength(1))),
        cells: z.optional(
          z
            .array(
              z.object({
                action: z.enum(['insert', 'edit', 'move', 'delete']),
                id: z.optional(path),
                index: z.optional(index),
                type: z.optional(z.enum(['code', 'markdown'])),
                source: z.optional(source),
              }),
            )
            .check(z.minLength(1)),
        ),
      },
      async ({ path, edits, cells }) => {
        if (!!edits === !!cells) throw Error('Specify edits or cells');
        const ref = await editable(path);
        let value = ref.project.files.get(ref.path);
        if (cells) {
          if (!isNotebook(path)) throw Error('Expected .ipynb');
          const result = patchCells(value, cells);
          return { path: write(ref, result.source), ids: result.ids };
        }
        for (const { before, after } of edits) {
          if (typeof value !== 'string' || value.split(before).length !== 2)
            throw Error('Expected one exact match: ' + before.slice(0, 100));
          value = value.replace(before, () => after);
        }
        return write(ref, value);
      },
    );
    action(
      'files',
      'move_file',
      'Move or explicitly delete a file or folder.',
      {
        path,
        action: z.enum(['move', 'delete']),
        destination: z.optional(path),
      },
      async (input) => {
        if ((input.action === 'move') !== !!input.destination)
          throw Error('Only move requires a destination');
        const ref = await editable(input.path),
          dest = input.destination && (await file(input.destination));
        if (dest && ref.project.id !== dest.project.id) throw Error('Use shell mv across projects');
        guard();
        const moved = [];
        for (const [key, data] of ref.project.files) {
          if (key !== ref.path && !key.startsWith(ref.path + '/')) continue;
          const suffix = key.slice(ref.path.length);
          if (!equal(seen.get(ref.key + suffix), data)) throw Error('Read before moving: ' + key);
          moved.push([suffix, data]);
        }
        ref.project.move(ref.path, dest?.path, 'agent');
        for (const [suffix, data] of moved) {
          seen.delete(ref.key + suffix);
          if (dest) seen.set(dest.key + suffix, data);
        }
        return true;
      },
    );
    action(
      'core',
      'shell',
      'Browser Bash with Unix commands, rg, gzip, gunzip, zip [-r] new.zip files, unzip [-l] file.zip [-d dir], pipes, redirection and live python -c or python file. No network or host files.',
      { command: path },
      ({ command }) => shell(command, signal, folder, seen, writable),
    );
    action(
      'files',
      'archive',
      'pack: ZIP selected project files/folders (paths) to a new relative .zip path. import: extract ZIP path to a new relative folder. download: request browser download of one readable file at path. export: download the whole project ZIP. Only request browser downloads for user-requested files.',
      {
        action: z.enum(['pack', 'import', 'download', 'export']),
        path: z.optional(path),
        paths: z.optional(z.array(path).check(z.minLength(1))),
        folder: z.optional(path),
      },
      async (input) => {
        const project = await resolveProject(folder);
        guard();
        if (input.action === 'export') {
          if (input.path || input.paths || input.folder)
            throw Error('Use download for one file or pack for a selection');
          await downloadWorkspace(project, project === ctx.project ? ctx.exportNotebook : () => undefined);
          return 'Download requested';
        }
        if (!input.path) throw Error('Specify path');
        if (input.action === 'download') {
          const data = await read(input.path);
          guard();
          const name = input.path.split('/').pop();
          download(name, data);
          return { requested: name };
        }
        writable(project.id);
        if (input.action === 'pack') {
          const out = normalizePath(input.path);
          if (!/\.zip$/i.test(out)) throw Error('Expected .zip output');
          const bytes = packFiles(project, input.paths);
          if (project.occupied(out)) throw Error('Already exists: ' + out);
          project.write(out, bytes, 'agent');
          seen.set(absolute(out), bytes);
          return { path: out, bytes: bytes.length };
        }
        const data = await read(input.path);
        guard();
        writable(project.id);
        const paths = extractFiles(project, data, input.folder ?? 'imported');
        for (const path of paths) seen.set(absolute(path), project.files.get(path));
        return paths;
      },
    );
  }
  return { file, read, text, editable, write, register };
}
