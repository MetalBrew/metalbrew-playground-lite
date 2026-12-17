import { fileContent } from './filesystem.js';
import { normalizePath } from './workspace.js';

export async function importAttachments(project, attachments, signal) {
  const images = [], changes = new Map();
  for (const { file } of attachments) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const name = normalizePath(file.name);
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = name.slice(stem.length);
    let path = 'attachments/' + name;
    for (let i = 2; project.files.has(path) || changes.has(path); i++) {
      path = 'attachments/' + stem + '-' + i + extension;
    }
    changes.set(path, fileContent(bytes));
    if (/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
      images.push({ type: 'text', text: path }, { type: 'image', image: bytes, mediaType: file.type });
    }
  }
  if (changes.size) project.apply(changes, 'user');
  return { paths: [...changes.keys()], images };
}
