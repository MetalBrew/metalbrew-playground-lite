import Undo from '@icon-park/svg/es/icons/Undo';
import Right from '@icon-park/svg/es/icons/Right';
import FileText from '@icon-park/svg/es/icons/FileText';
import { glyph } from '../ui/lite-icons.js';
import { changeSummary } from './change-summary.js';
import { button, element } from '../ui/controls.js';
import { msg } from '../locales/index.js';
import { runtime, openScene } from './host.js';

function counts({ added, removed }) {
  const stats = element('span', 'agent-counts');
  stats.append(element('span', 'added', '+' + added), element('span', 'removed', '−' + removed));
  return stats;
}

function preview(pre, { binary, before, after, changes }) {
  if (binary) {
    pre.textContent =
      msg.createMode.binaryFile + ' · ' + (before?.length ?? 0) + ' → ' + (after?.length ?? 0) + ' B';
    return;
  }
  for (const { heading, value, added } of changes) {
    if (heading) {
      pre.append(element('b', '', heading + '\n'));
      continue;
    }
    const prefix = added ? '+ ' : '− ';
    const text = value
      .slice(0, 12000)
      .replace(/\n$/, '')
      .split('\n')
      .map((line) => prefix + line)
      .join('\n');
    pre.append(element('span', added ? 'added' : 'removed', text + (value.length > 12000 ? '…' : '') + '\n'));
  }
}

export function showChanges(item, box, undo) {
  if (!item.diff?.size) return;
  const summary = changeSummary(item.diff);
  const list = element('details', 'agent-diff disclosure');
  list.open = summary.files.length <= 5 && summary.added + summary.removed <= 250;
  const header = element('summary', 'agent-diff-header');
  header.innerHTML = glyph(Right, 14);
  header.append(
    element('strong', '', msg.createMode.fileChanges(summary.files.length)),
    counts(summary),
    button(msg.createMode.undoTurn, Undo, (event) => {
      event.preventDefault();
      undo();
    }),
  );
  list.append(header);
  for (const file of summary.files) {
    const { key, id, path, before, after, from, target } = file;
    const display = path.replace(/^(actions\/[^/]+\/)([a-f0-9]{8})-[a-f0-9-]{27}\//, '$1$2…/');
    const name = (runtime()?.project.id === id ? '' : id + '/') + display;
    const title = (from && before !== undefined ? from + ' → ' : '') + name;
    const row = element('details', 'disclosure');
    const head = element('summary', '');
    const label = element('span', 'agent-filename', title);
    label.title = key;
    label.translate = false;
    head.innerHTML = glyph(Right, 14);
    head.append(label, file.binary ? element('small', '', msg.createMode.binaryFile) : counts(file));
    const pre = element('pre', '');
    row.append(head, pre);
    row.ontoggle = () => {
      if (row.open && !pre.childNodes.length) preview(pre, file);
    };
    if (after != null && id !== 'Explore') {
      const open = button(msg.createMode.openFile + ' · ' + name, FileText, async (event) => {
        event.preventDefault();
        try {
          if (runtime()?.project.id !== id) await openScene(id, AbortSignal.timeout(90000));
          runtime()?.editor.open(path);
          if (target) runtime()?.editors.get(target)?.dom.scrollIntoView({ block: 'center' });
        } catch (error) {
          runtime()?.ui.toast(error.message);
        }
      });
      head.append(open);
    }
    list.append(row);
  }
  box.append(list);
}
