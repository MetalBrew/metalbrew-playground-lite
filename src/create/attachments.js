import { fileContent } from '../workspace/filesystem.js';
import { normalizePath, uniquePath } from '../workspace/store.js';

export const attachmentFolder = 'tmp/attachments/';

export async function importAttachments(project, files, signal) {
  const changes = new Map();
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const name = normalizePath(file.name.split('/').pop());
    const path = uniquePath(attachmentFolder + name, (path) => project.occupied(path) || changes.has(path));
    changes.set(path, fileContent(bytes));
  }
  if (changes.size) project.apply(changes, 'user');
  return [...changes.keys()];
}
