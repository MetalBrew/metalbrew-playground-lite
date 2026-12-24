import { Editor, Node } from '@tiptap/core';
import { StarterKit } from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { TableKit } from '@tiptap/extension-table';
import { Image } from '@tiptap/extension-image';
import TextBold from '@icon-park/svg/es/icons/TextBold';
import TextItalic from '@icon-park/svg/es/icons/TextItalic';
import Link from '@icon-park/svg/es/icons/LinkOne';
import Check from '@icon-park/svg/es/icons/Check';
import Down from '@icon-park/svg/es/icons/Down';
import { element, button } from '../ui/controls.js';
import { locale } from '../locales/index.js';
import './rich-text.css';

const t = (zh, en) => (locale === 'zh' ? zh : en);

function formatting(editor, host) {
  const tools = element('div', 'rich-tools');
  tools.popover = 'manual';
  const choices = element('div', 'rich-blocks');
  choices.hidden = true;
  const styles = [
    [t('正文', 'Paragraph'), 'paragraph', (c) => c.setParagraph()],
    ...[1, 2, 3].map((level) => [
      t('标题 ', 'Heading ') + level,
      'heading',
      (c) => c.toggleHeading({ level }),
      { level },
    ]),
    [t('编号列表', 'Numbered list'), 'orderedList', (c) => c.toggleOrderedList()],
    [t('项目符号列表', 'Bullet list'), 'bulletList', (c) => c.toggleBulletList()],
  ];
  const select = button(styles[0][0], Down, () => {
    choices.hidden = !choices.hidden;
  });
  const label = element('span', '');
  select.prepend(label);
  for (const [name, , command] of styles)
    choices.append(
      button(
        name,
        Check,
        () => {
          command(editor.chain().focus()).run();
          choices.hidden = true;
        },
        name,
      ),
    );
  const url = element('input', 'rich-url');
  url.placeholder = 'https://';
  url.setAttribute('aria-label', t('链接地址', 'Link URL'));
  const apply = button(t('应用', 'Apply'), Check, () => {
    const href = url.value.trim();
    const chain = editor.chain().focus().extendMarkRange('link');
    (href ? chain.setLink({ href }) : chain.unsetLink()).run();
    hide();
  });
  const link = button(t('链接', 'Link'), Link, () => {
    choices.hidden = true;
    url.value = editor.getAttributes('link').href || '';
    tools.classList.add('editing-link');
    position();
    url.focus();
    url.select();
  });
  url.onkeydown = (event) => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      apply.click();
    } else if (event.key === 'Escape') {
      hide();
      editor.commands.focus();
    }
  };
  const bold = button(t('粗体', 'Bold'), TextBold, () => editor.chain().focus().toggleBold().run());
  const italic = button(t('斜体', 'Italic'), TextItalic, () => editor.chain().focus().toggleItalic().run());
  bold.classList.add('rich-bold');
  tools.append(link, bold, italic, select, choices, url, apply);
  tools.onmousedown = (event) => {
    if (event.target !== url) event.preventDefault();
  };
  tools.onfocusout = (event) => {
    if (!tools.contains(event.relatedTarget)) hide();
  };
  host.append(tools);
  function hide() {
    tools.classList.remove('editing-link');
    choices.hidden = true;
    if (tools.matches(':popover-open')) tools.hidePopover();
  }
  let selecting = false,
    rect;
  function position() {
    tools.style.left = Math.max(8, Math.min(innerWidth - tools.offsetWidth - 8, rect.left)) + 'px';
    tools.style.top = (rect.top > 55 ? rect.top - tools.offsetHeight - 6 : rect.bottom + 5) + 'px';
  }
  function update() {
    if (selecting || tools.contains(document.activeElement)) return;
    const { empty, from, to } = editor.state.selection;
    if (!host.isConnected || !editor.isFocused || empty || !editor.state.doc.textBetween(from, to))
      return hide();
    rect = window.getSelection()?.rangeCount && window.getSelection().getRangeAt(0).getBoundingClientRect();
    if (!rect || !rect.width) return hide();
    label.textContent =
      styles.slice(1).find(([, key, , attrs]) => editor.isActive(key, attrs))?.[0] ?? styles[0][0];
    for (const row of choices.children)
      row.setAttribute('aria-checked', String(row.textContent === label.textContent));
    for (const [key, control] of Object.entries({ bold, italic, link }))
      control.setAttribute('aria-pressed', editor.isActive(key));
    if (!tools.matches(':popover-open')) tools.showPopover();
    position();
    choices.classList.toggle('above', rect.top > innerHeight / 2);
  }
  let frame;
  function refresh() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(update);
  }
  function endSelection() {
    selecting = false;
    document.removeEventListener('pointerup', endSelection, true);
    document.removeEventListener('pointercancel', endSelection, true);
    refresh();
  }
  editor.view.dom.addEventListener('pointerdown', () => {
    selecting = true;
    hide();
    document.addEventListener('pointerup', endSelection, true);
    document.addEventListener('pointercancel', endSelection, true);
  });
  editor
    .on('transaction', refresh)
    .on('blur', ({ event }) => {
      if (!tools.contains(event.relatedTarget)) hide();
    })
    .on('destroy', () => {
      if (selecting) endSelection();
      cancelAnimationFrame(frame);
      tools.remove();
    });
  host.onscroll = hide;
}

function skillNode(skills, chip) {
  return Node.create({
    name: 'skill',
    inline: true,
    group: 'inline',
    atom: true,
    selectable: false,
    addAttributes: () => ({ id: { default: '' } }),
    renderHTML: ({ node }) => chip(node.attrs.id),
    renderText: ({ node }) => '$' + node.attrs.id,
    renderMarkdown: (node) => '$' + node.attrs.id,
    parseMarkdown: (token) => ({ type: 'skill', attrs: { id: token.id } }),
    markdownTokenizer: {
      name: 'skill',
      level: 'inline',
      start: (src) => src.indexOf('$'),
      tokenize(src) {
        const match = /^\$([a-z0-9_-]+)\b/i.exec(src);
        if (match && skills.some((s) => s.id === match[1]))
          return { type: 'skill', raw: match[0], id: match[1] };
      },
    },
  });
}

export function richText(host, source, change, options = {}) {
  const { skills, chip, resolveImage, label } = options;
  const images = Image.extend({
    renderHTML({ node }) {
      const { src, alt, title } = node.attrs;
      const url = resolveImage?.(src) || (/^https?:\/\//i.test(src) ? src : null);
      return ['img', { src: url, alt, title, loading: 'lazy', referrerpolicy: 'no-referrer' }];
    },
  });
  const editor = new Editor({
    element: host,
    content: source,
    contentType: 'markdown',
    enablePasteRules: true,
    extensions: [
      StarterKit.configure({
        trailingNode: false,
        link: { openOnClick: false },
        heading: { levels: [1, 2, 3, 4, 5, 6] },
      }),
      Markdown,
      TableKit,
      images,
      ...(skills ? [skillNode(skills, chip)] : []),
    ],
    editorProps: {
      attributes: {
        class: 'rich-document notebook-markdown',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
      },
      handlePaste(view, event) {
        const data = event.clipboardData;
        if (!data || data.types.includes('text/html') || editor.isActive('codeBlock')) return false;
        const text = data.getData('text/plain');
        if (!/^(#{1,6} |[-*+] |[0-9]+\. |> |\x60{3})|\*\*[^*]+\*\*|\[.+\]\(.+\)/m.test(text)) return false;
        return editor.commands.insertContent(text, { contentType: 'markdown' });
      },
      handleKeyDown(view, event) {
        if (event.key === 'Escape') {
          view.dom.blur();
          return true;
        }
        if (event.key !== 'Enter' || view.composing || event.isComposing) return false;
        if (editor.isActive('codeBlock')) {
          const { $from } = view.state.selection;
          const line = $from.parent.textContent.slice(0, $from.parentOffset).split('\n').at(-1);
          const indent = line.match(/^\s*/)[0];
          if (!indent && !event.shiftKey) return false;
          if (indent && indent === line) {
            view.dispatch(view.state.tr.insertText('\n', $from.pos - indent.length, view.state.selection.to));
          } else view.dispatch(view.state.tr.insertText('\n' + indent));
          return true;
        }
        if (event.shiftKey && skills) {
          return editor.isActive('listItem')
            ? editor.commands.splitListItem('listItem') || editor.commands.liftListItem('listItem')
            : editor.commands.splitBlock();
        }
        return false;
      },
    },
    onUpdate({ editor }) {
      const { doc } = editor.state;
      const plain =
        skills &&
        doc.children.every(
          (block) =>
            block.type.name === 'paragraph' &&
            block.children.every((node) => !node.marks.length && (node.isText || node.type.name === 'skill')),
        );
      change(
        plain
          ? doc.textBetween(0, doc.content.size, '\n', (node) => '$' + node.attrs.id)
          : editor.getMarkdown(),
      );
    },
  });
  formatting(editor, host);
  return editor;
}
