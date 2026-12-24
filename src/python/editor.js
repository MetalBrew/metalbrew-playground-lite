import { msg } from '../locales/index.js';
import '@fontsource-variable/jetbrains-mono';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  Decoration,
  lineNumbers,
  highlightActiveLineGutter,
  keymap,
  drawSelection,
  highlightActiveLine,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput } from '@codemirror/language';
import { python } from '@codemirror/lang-python';
import {
  closeBrackets,
  closeBracketsKeymap,
  autocompletion,
  completionKeymap,
} from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import Up from '@icon-park/svg/es/icons/Up';
import Down from '@icon-park/svg/es/icons/Down';
import { currentTheme, observeTheme } from '../ui/theme.js';

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--code-keyword)' },
  { tag: [tags.name, tags.variableName], color: 'var(--code-ink)' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: 'var(--code-function)',
  },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--code-string)' },
  { tag: [tags.number, tags.bool], color: 'var(--code-number)' },
  {
    tag: tags.comment,
    color: 'var(--code-comment)',
    fontFamily: '"Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif',
    fontStyle: 'normal',
  },
  { tag: tags.operator, color: 'var(--code-operator)' },
  { tag: tags.className, color: 'var(--code-class)' },
  { tag: tags.punctuation, color: 'var(--code-punctuation)' },
]);
const editorAppearance = {
  '&': { backgroundColor: 'transparent', color: 'var(--code-ink)', fontSize: '13px' },
  '.cm-content': {
    fontFamily: '"JetBrains Mono Variable", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", monospace',
    lineHeight: '1.75',
    padding: '8px 0 14px',
    caretColor: 'var(--accent-ink)',
  },
  '.cm-scroller': { fontFamily: 'inherit', overflowX: 'hidden' },
  '.cm-gutters': {
    backgroundColor: 'var(--code-gutter)',
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    color: 'var(--code-line)',
    border: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 9px 0 8px', minWidth: '28px' },
  '.cm-activeLine,.cm-activeLineGutter': { backgroundColor: 'var(--code-active)' },
  '.cm-cursor': { borderLeftColor: 'var(--accent-ink)' },
  '&.cm-focused .cm-selectionBackground,.cm-selectionBackground': {
    backgroundColor: 'var(--code-selection)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--code-tooltip)',
    borderColor: 'var(--border)',
    borderRadius: '8px',
  },
};
const editorThemes = {
  dark: EditorView.theme(editorAppearance, { dark: true }),
  light: EditorView.theme(editorAppearance, { dark: false }),
};

const wrappedIndent = EditorView.decorations.compute(['doc'], (state) => {
  const lines = [];
  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i);
    let columns = 0;
    for (const char of line.text) {
      if (char === ' ') columns++;
      else if (char === '\t') columns += 4 - (columns % 4);
      else break;
    }
    if (columns)
      lines.push(
        Decoration.line({
          attributes: { style: `padding-left:calc(6px + ${columns}ch);text-indent:-${columns}ch` },
        }).range(line.from),
      );
  }
  return Decoration.set(lines);
});

export function createPythonEditor({
  parent,
  source,
  label = msg.notebook.editor,
  language = 'Python',
  change = () => {},
  measure = () => {},
  readonly = false,
  extensions = [],
}) {
  const theme = new Compartment();
  const editor = new EditorView({
    parent,
    state: EditorState.create({
      doc: source,
      extensions: [
        EditorView.lineWrapping,
        wrappedIndent,
        EditorState.tabSize.of(4),
        lineNumbers(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        language === 'Python' ? python() : [],
        syntaxHighlighting(highlight),
        theme.of(editorThemes[currentTheme()]),
        EditorState.readOnly.of(readonly),
        keymap.of([
          indentWithTab,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...completionKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) change(update.state.doc.toString());
          if (update.docChanged || update.heightChanged) requestAnimationFrame(measure);
        }),
        EditorView.contentAttributes.of({ 'aria-label': label }),
        extensions,
      ],
    }),
  });
  const unobserve = observeTheme((value) =>
    editor.dispatch({ effects: theme.reconfigure(editorThemes[value]) }),
  );
  const destroy = editor.destroy.bind(editor);
  editor.destroy = () => {
    unobserve();
    destroy();
  };
  return editor;
}

export function codeFoldButton(expand, action, sourceId) {
  const icon = (expand ? Down : Up)({
    theme: 'outline',
    size: 14,
    fill: 'currentColor',
    strokeWidth: 3,
  }).replace(/<\?xml[^>]*>/g, '');
  return `<button type="button" class="cell-${expand ? 'expand' : 'collapse'}" ${action} aria-controls="${sourceId}" ${expand ? 'aria-expanded="false"' : `aria-label="${msg.notebook.collapseCell}" title="${msg.notebook.collapseCell}"`} aria-hidden="true" inert>${expand ? msg.notebook.expandCell : ''}${icon}</button>`;
}

export function updateCodeFold(row, editor, folded, selector, previewLines = 5) {
  const lineHeight = parseFloat(getComputedStyle(editor.contentDOM).lineHeight);
  const previewHeight = previewLines * lineHeight + 22;
  const available = Math.max(editor.contentHeight, editor.state.doc.lines * lineHeight) > previewHeight + 1;
  const collapsed = available && folded;
  row.querySelector('.cell-source').style.height = `${collapsed ? previewHeight : editor.dom.offsetHeight}px`;
  row.classList.toggle('is-collapsed', collapsed);
  row.classList.toggle('is-foldable', available);
  for (const toggle of row.querySelectorAll(selector)) {
    const visible = available && (toggle.classList.contains('cell-expand') ? collapsed : !collapsed);
    toggle.inert = !visible;
    toggle.setAttribute('aria-hidden', String(!visible));
    toggle.setAttribute('aria-expanded', String(!collapsed));
  }
  row.querySelector('.cell-editor').inert = collapsed;
}
