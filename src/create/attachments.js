import { fileContent } from '../workspace/filesystem.js';
import { normalizePath, uniquePath } from '../workspace/store.js';

export async function importAttachments(project, files, signal) {
  const changes = new Map();
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const name = normalizePath(file.name);
    const path = uniquePath('upload/' + name, (path) => project.occupied(path) || changes.has(path));
    changes.set(path, fileContent(bytes));
  }
  if (changes.size) project.apply(changes, 'user');
  return [...changes.keys()];
}

export function attachmentImages(project, paths) {
  const images = [];
  for (const path of paths) {
    const data = project.files.get(path);
    if (data == null) throw Error('File missing: ' + path);
    const ext = path.split('.').pop().toLowerCase();
    if (data instanceof Uint8Array && ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
      images.push({
        name: '/workspace/' + project.id + '/' + path,
        data,
        mediaType: 'image/' + (ext === 'jpg' ? 'jpeg' : ext),
      });
    }
  }
  return images;
}
