import { Skill } from '../ui/custom-icons.js';
import { element } from '../ui/controls.js';
import { renderGlyph } from '../ui/lite-icons.js';
import { locale } from '../locales/index.js';
import { skills } from './skills.js';

export function skillChip(id) {
  const skill = skills.find((s) => s.id === id);
  const chip = element('span', 'agent-skill');
  chip.contentEditable = 'false';
  chip.innerHTML = renderGlyph(Skill, 16);
  chip.append(skill?.[locale] || id);
  chip.title = '$' + id;
  return chip;
}

export function draftField(host, onError) {
  let editor,
    loading,
    disposed = false,
    draft = '';
  function changed(value) {
    draft = value;
    host.dataset.empty = String(editor?.isEmpty ?? !value);
    host.dispatchEvent(new Event('draftchange'));
  }
  async function load() {
    if (editor || loading) return loading;
    loading = import('./rich-text.js')
      .then(({ richText }) => {
        if (disposed) return;
        editor = richText(host, draft, changed, { label: host.dataset.placeholder, skills, chip: skillChip });
      })
      .catch((error) => {
        onError(error.message);
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  }
  return {
    host,
    load,
    destroy() {
      disposed = true;
      editor?.destroy();
    },
    get value() {
      return draft;
    },
    set value(value) {
      draft = value;
      editor?.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
      host.dataset.empty = String(!value);
    },
    set placeholder(value) {
      host.dataset.placeholder = value;
      editor?.view.dom.setAttribute('aria-label', value);
    },
    async focus() {
      await load();
      editor?.commands.focus('end');
    },
    prefix() {
      if (!editor?.isFocused || !editor.state.selection.empty) return '';
      const { $from } = editor.state.selection;
      return $from.parent.textBetween(0, $from.parentOffset, '', ' ');
    },
    insertSkill(id, replace = 0) {
      if (!editor) return;
      const { from, to } = editor.state.selection;
      const space = !replace && /\S$/.test(this.prefix()) ? [{ type: 'text', text: ' ' }] : [];
      editor
        .chain()
        .focus()
        .insertContentAt({ from: from - replace, to }, [
          ...space,
          { type: 'skill', attrs: { id } },
          { type: 'text', text: ' ' },
        ])
        .run();
    },
  };
}
