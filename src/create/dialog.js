import { bindDialog } from '../ui/dialog.js';
import { msg } from '../locales/index.js';
import { button, element } from './controls.js';

export function ask(title, description, action, initial) {
  return new Promise(resolve => {
    const dialog = element('dialog', 'cr-dialog');
    const form = element('form', '');
    const modal = bindDialog(dialog, () => finish(null));
    const field = element('input', '');
    const editing = initial !== undefined;
    dialog.setAttribute('aria-label', title);
    dialog.append(form);
    form.append(element('strong', '', title));
    if (description) form.append(element('p', '', description));
    if (editing) {
      field.value = initial;
      field.required = true;
      field.setAttribute('aria-label', title);
      form.append(field);
    }
    const cancel = button(msg.createMode.cancel, null, () => finish(null));
    const submit = button(action, null);
    submit.type = 'submit';
    submit.classList.add(editing ? 'primary' : 'danger-action');
    const footer = element('footer', '');
    footer.append(cancel, submit);
    form.append(footer);
    form.onsubmit = event => {
      event.preventDefault();
      if (!editing || field.value.trim()) finish(editing ? field.value.trim() : true);
    };
    function finish(result) {
      modal.close({ remove: true });
      resolve(result);
    }
    modal.open();
    if (editing) {
      field.focus();
      field.setSelectionRange(initial.lastIndexOf('/') + 1, initial.lastIndexOf('.') > initial.lastIndexOf('/') ? initial.lastIndexOf('.') : initial.length);
    }
  });
}
