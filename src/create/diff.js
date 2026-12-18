import { diffLines } from 'diff';
import { isNotebook, parseDocument } from './workspace.js';
import { button, element } from './controls.js';
import { msg } from '../locales/index.js';
import { runtime, openScene } from './host.js';

function lines(pre, before = '', after = '') {
  const chunks = diffLines(before ?? '', after ?? '', { timeout: 60 }) ??
    [{ value: before ?? '', removed: true }, { value: after ?? '', added: true }];
  for (const { value, added, removed } of chunks) {
    if (!added && !removed) continue;
    const prefix = added ? '+ ' : '− ';
    const content = value.slice(0, 12000).replace(/\n$/, '').split('\n').map(line => prefix + line).join('\n');
    pre.append(element('span', added ? 'added' : 'removed', content + (value.length > 12000 ? '…' : '') + '\n'));
  }
}
export function showChanges(item, box) {
  if (!item.diff?.size) return;
  const list = element('section', 'agent-diff');
  list.append(element('strong', '', msg.createMode.fileChanges));
  for (const [key, { before, after, from }] of item.diff) {
    const [, , id, ...rest] = key.split('/');
    const path = rest.join('/');
    const kind = after === undefined ? '−' : before === undefined ? '+' : '~';
    const local = runtime()?.project.id === id;
    const display = path.replace(/^(actions\/)([a-f0-9]{8})-[a-f0-9-]{27}\//, '$1$2…/');
    const title = (from ? from + ' → ' : kind + ' ') + (local ? '' : id + '/') + display;
    const row = element('details', 'cr-operation');
    const pre = element('pre', '');
    row.title = key;
    row.append(element('summary', '', title), pre);
    let target;
    row.ontoggle = () => {
      if (!row.open || pre.childNodes.length) return;
      if ([before, after].some(v => v instanceof Uint8Array)) {
        pre.textContent = msg.createMode.binaryFile + ' · ' + (before?.length ?? 0) + ' → ' + (after?.length ?? 0) + ' B';
      } else if (isNotebook(path)) {
        const cells = raw => new Map((raw ? parseDocument(raw).cells : []).map((c, i) => [c.id, { ...c, i }]));
        const old = cells(before), next = cells(after);
        for (const id of new Set([...next.keys(), ...old.keys()])) {
          const a = old.get(id), b = next.get(id);
          if (a?.source === b?.source && a?.i === b?.i && a?.cell_type === b?.cell_type) continue;
          if (b) target ??= id;
          pre.append(element('b', '', [id, a ? a.i + 1 : '–', '→', b ? b.i + 1 : '–'].join(' ') + '\n'));
          lines(pre, a?.source, b?.source);
        }
        if (!pre.childNodes.length) lines(pre, before, after);
      } else lines(pre, before, after);
    };
    if (after != null && id !== 'Explore') row.append(button(msg.createMode.openFile, null, async () => {
      try {
        if (runtime()?.project.id !== id) await openScene(id, AbortSignal.timeout(90000));
        runtime()?.editor.open(path);
        if (target) runtime()?.editors.get(target)?.dom.scrollIntoView({ block: 'center' });
      } catch (error) { pre.textContent = error.message; }
    }));
    list.append(row);
  }
  box.append(list);
}
