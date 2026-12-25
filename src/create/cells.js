import { renderMarkdown } from '../notebook/output.js';
import More from '@icon-park/svg/es/icons/More';
import Up from '@icon-park/svg/es/icons/Up';
import Down from '@icon-park/svg/es/icons/Down';
import Delete from '@icon-park/svg/es/icons/Delete';
import Edit from '@icon-park/svg/es/icons/Edit';
import Code from '@icon-park/svg/es/icons/Code';
import Text from '@icon-park/svg/es/icons/Text';
import { ask } from '../ui/prompt.js';
import { randomUUID } from '../authoring/uuid.js';
import { button, element, menuButton } from '../ui/controls.js';
import { msg } from '../locales/index.js';
import { parseDocument } from '../workspace/store.js';

function applyCell(cells, { action, id, type = 'code', source, index }) {
  if (action === 'edit' && source == null) throw Error('Missing source');
  if (action === 'move' && index == null) throw Error('Missing index');
  const i = cells.findIndex((cell) => cell.id === id);
  if (action !== 'insert' && i === -1) throw Error('Missing cell');
  if (action === 'insert') {
    id = randomUUID();
    cells.splice(index ?? cells.length, 0, {
      cell_type: type,
      id,
      source: source ?? '',
      metadata: {},
      ...(type === 'code' && { outputs: [], execution_count: null }),
    });
  } else if (action === 'delete') cells.splice(i, 1);
  else if (action === 'move') cells.splice(index, 0, ...cells.splice(i, 1));
  else if (action === 'edit') cells[i].source = source;
  return id;
}

export function patchCells(value, edits) {
  const book = parseDocument(value);
  const ids = edits.map((edit) => applyCell(book.cells, edit));
  return { source: JSON.stringify(book, null, 2), ids };
}

function editCell(project, edit, origin) {
  const path = project.book;
  if (!path) throw Error(msg.createMode.noNotebook);
  const { source, ids } = patchCells(project.files.get(path), [edit]);
  project.write(path, source, origin);
  return ids[0];
}

export function createCellControls({ project, detail, editors }) {
  const doc = detail.querySelector('.notebook-document');
  const footer = element('div', 'cr-add');
  doc.after(footer);
  function markdown(row, id) {
    if (row.querySelector('textarea')) return;
    const field = element('textarea', 'cr-md');
    field.value = parseDocument(project.files.get(project.book)).cells.find((c) => c.id === id).source;
    const initial = field.value;
    field.rows = Math.min(18, Math.max(5, field.value.split('\n').length + 3));
    row.replaceChildren(field);
    field.oninput = () => editCell(project, { action: 'edit', id, source: field.value }, 'markdown');
    field.onblur = () => {
      field.remove();
      if (!row.isConnected || !project.book) return;
      const latest = parseDocument(project.files.get(project.book)).cells.find((c) => c.id === id);
      if (!latest || row.childNodes.length) return;
      row.innerHTML = renderMarkdown(latest.source);
      decorate();
    };
    field.onkeydown = (event) => {
      if (event.key === 'Escape') {
        field.value = initial;
        field.oninput();
        field.blur();
      }
      if (event.key === 'Enter' && event.shiftKey) field.blur();
    };
    field.focus();
  }
  function add(type, index) {
    const id = editCell(project, { action: 'insert', type, index });
    const editor = editors.get(id);
    if (editor) {
      editor.dom.scrollIntoView({ block: 'nearest' });
      editor.focus();
    } else markdown(doc.querySelector('[data-markdown="' + id + '"]'), id);
  }
  footer.append(
    button(msg.createMode.insertCode, Code, () => add('code'), 'Python'),
    button(msg.createMode.insertMarkdown, Text, () => add('markdown'), 'Markdown'),
  );
  function decorate() {
    for (const row of doc.querySelectorAll(':scope > [data-cell], :scope > [data-markdown]')) {
      if (row.querySelector('.cr-cell-tools, .cr-md')) continue;
      const id = row.dataset.cell || row.dataset.markdown;
      const index = () => [...doc.children].indexOf(row);
      const bar = menuButton(msg.createMode.cellActions, More, () => {
        const items = [];
        const item = (title, icon, fn) => items.push(button(title, icon, fn, title));
        if (row.dataset.markdown) item(msg.createMode.editMarkdown, Edit, () => markdown(row, id));
        if (!index()) {
          item(msg.createMode.codeAbove, Code, () => add('code', 0));
          item(msg.createMode.markdownAbove, Text, () => add('markdown', 0));
        }
        item(msg.createMode.codeBelow, Code, () => add('code', index() + 1));
        item(msg.createMode.markdownBelow, Text, () => add('markdown', index() + 1));
        for (const [icon, delta, label] of [
          [Up, -1, msg.createMode.moveUp],
          [Down, 1, msg.createMode.moveDown],
        ]) {
          if (doc.children[index() + delta])
            item(label, icon, () => editCell(project, { id, action: 'move', index: index() + delta }));
        }
        item(msg.createMode.delete, Delete, async () => {
          if ((await ask(msg.createMode.deleteThisCell, '', msg.createMode.delete)) && row.isConnected)
            editCell(project, { action: 'delete', id });
        });
        return items;
      });
      bar.classList.add('cr-cell-tools');
      if (row.dataset.markdown) row.ondblclick = () => markdown(row, id);
      if (row.dataset.cell) row.querySelector('header>div').append(bar);
      else row.prepend(bar);
    }
  }
  decorate();
  const unsubscribe = project.subscribe((changes, origin) => {
    if (origin !== 'editor') decorate();
  });
  return () => {
    unsubscribe();
    footer.remove();
    doc.querySelectorAll('.cr-cell-tools').forEach((item) => item.remove());
    doc.querySelectorAll('[data-markdown]').forEach((item) => {
      item.ondblclick = null;
    });
  };
}
