import Caution from '@icon-park/svg/es/icons/Caution';
import { glyph } from './lite-icons.js';
import './prompt.css';
import { bindDialog } from './dialog.js';
import { msg } from '../locales/index.js';
import { button, element } from './controls.js';

export function ask(
  title,
  description,
  action,
  { initial, validate, alternative, signal, source, warning = false, readSeconds = 0 } = {},
) {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'cr-dialog');
    const form = element('form', '');
    const modal = bindDialog(dialog, () => finish(null));
    const field = element('input', '');
    const editing = initial !== undefined;
    dialog.setAttribute('aria-label', title);
    dialog.append(form);
    if (warning) {
      dialog.classList.add('cr-warning');
      form.innerHTML = glyph(Caution, 24);
    }
    form.append(element('strong', '', title));
    if (description) form.append(element('p', '', description));
    if (source) form.append(element('pre', 'cr-approval-code', source));
    if (editing) {
      field.value = initial;
      field.required = true;
      field.oninput = () => field.setCustomValidity('');
      field.setAttribute('aria-label', title);
      form.append(field);
    }
    const cancel = button(msg.createMode.cancel, null, () => finish(null));
    const submit = button(action, null);
    submit.type = 'submit';
    submit.classList.add(warning ? 'ws-primary' : editing ? 'primary' : 'danger-action');
    const footer = element('footer', '');
    footer.append(cancel);
    if (alternative) footer.append(button(alternative, null, () => finish('alternative')));
    footer.append(submit);
    form.append(footer);
    let timer;
    if (readSeconds) {
      submit.disabled = true;
      submit.textContent = action + ' (' + readSeconds + ')';
      timer = setInterval(() => {
        if (document.hidden) return;
        if (--readSeconds) submit.textContent = action + ' (' + readSeconds + ')';
        else {
          clearInterval(timer);
          submit.textContent = action;
          submit.disabled = false;
        }
      }, 1000);
    }
    form.onsubmit = (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const name = field.value.trim();
      if (editing) {
        field.setCustomValidity(!name ? msg.createMode.invalidPath : validate?.(name) || '');
        if (!field.reportValidity()) return;
      }
      finish(editing ? name : true);
    };
    const abort = () => finish(null);
    signal?.addEventListener('abort', abort, { once: true });
    function finish(result) {
      clearInterval(timer);
      signal?.removeEventListener('abort', abort);
      modal.close({ remove: true });
      resolve(result);
    }
    modal.open();
    if (editing) {
      field.focus();
      field.setSelectionRange(
        initial.lastIndexOf('/') + 1,
        initial.lastIndexOf('.') > initial.lastIndexOf('/') ? initial.lastIndexOf('.') : initial.length,
      );
    }
  });
}
