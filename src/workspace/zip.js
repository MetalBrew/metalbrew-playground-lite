import { pack, unpack } from '../../resources/workshop/archive.mjs';
import { fileContent } from './filesystem.js';
import { normalizePath } from './store.js';

export function packFiles(project, paths) {
  if (!paths?.length) throw Error('Select files or folders');
  const files = new Map();
  for (const path of paths) {
    normalizePath(path);
    let found = false;
    for (const [name, data] of project.files) {
      if (name !== path && !name.startsWith(path + '/')) continue;
      files.set(name, data);
      found = true;
    }
    if (!found) throw Error('File missing: ' + path);
  }
  return pack(files);
}

export function extractFiles(project, data, folder) {
  normalizePath(folder);
  if (!(data instanceof Uint8Array)) throw Error('Expected ZIP bytes');
  if (project.occupied(folder)) throw Error('Already exists: ' + folder);
  const changes = new Map();
  for (const [file, bytes] of Object.entries(unpack(data))) {
    const directory = file.endsWith('/');
    const name = normalizePath(folder + '/' + (directory ? file.slice(0, -1) : file));
    changes.set(name, directory ? null : fileContent(bytes));
  }
  project.apply(changes, 'external');
  return [...changes.keys()];
}
