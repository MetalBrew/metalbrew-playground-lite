import { diffLines } from 'diff';
import { isNotebook, parseDocument } from '../workspace/store.js';

function describe(path, before, after) {
  const changes = [];
  let added = 0,
    removed = 0,
    target;
  function lines(a = '', b = '') {
    const chunks = diffLines(a, b, { timeout: 60 }) ?? [
      { value: a, removed: true },
      { value: b, added: true },
    ];
    for (const chunk of chunks) {
      if (!chunk.value || (!chunk.added && !chunk.removed)) continue;
      const count = chunk.count ?? chunk.value.replace(/\n$/, '').split('\n').length;
      if (chunk.added) added += count;
      else removed += count;
      changes.push(chunk);
    }
  }
  const binary = before instanceof Uint8Array || after instanceof Uint8Array;
  if (!binary && isNotebook(path)) {
    const cells = (raw) => new Map((raw ? parseDocument(raw).cells : []).map((c, i) => [c.id, { ...c, i }]));
    let old, next;
    try {
      old = cells(before);
      next = cells(after);
    } catch {
      lines(before ?? '', after ?? '');
      return { added, removed, changes, target, binary };
    }
    for (const id of new Set([...next.keys(), ...old.keys()])) {
      const a = old.get(id),
        b = next.get(id);
      if (a?.source === b?.source && a?.i === b?.i && a?.cell_type === b?.cell_type) continue;
      if (b) target ??= id;
      changes.push({ heading: [id, a ? a.i + 1 : '–', '→', b ? b.i + 1 : '–'].join(' ') });
      lines(a?.source, b?.source);
    }
  } else if (!binary) lines(before ?? '', after ?? '');
  return { added, removed, changes, target, binary };
}

export function changeSummary(diff) {
  const rows = new Map(diff);
  for (const [key, change] of diff) {
    if (!change.from || change.before !== undefined || change.after === undefined) continue;
    const source = '/workspace/' + key.split('/')[2] + '/' + change.from;
    const original = rows.get(source);
    if (original && original.after === undefined) {
      rows.delete(source);
      rows.set(key, { ...change, before: original.before });
    }
  }
  const files = [];
  let added = 0,
    removed = 0;
  for (const [key, { before, after, from }] of rows) {
    const [, , id, ...rest] = key.split('/');
    const path = rest.join('/');
    const stats = describe(path, before, after);
    added += stats.added;
    removed += stats.removed;
    files.push({ key, id, path, before, after, from, ...stats });
  }
  return { files, added, removed };
}
