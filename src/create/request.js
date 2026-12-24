import Close from '@icon-park/svg/es/icons/Close';
import Send from '@icon-park/svg/es/icons/Send';
import { locale, msg } from '../locales/index.js';
import { button, element } from '../ui/controls.js';

export function requestPanel(composer, title, done) {
  const dialog = element('section', 'cr-request');
  dialog.setAttribute('aria-label', title);
  const header = element('header', '');
  const body = element('div', 'cr-request-body');
  const error = element('div', 'cr-request-error');
  error.role = 'alert';
  function close(value) {
    if (!dialog.parentNode) return;
    const focused = dialog.contains(document.activeElement);
    dialog.remove();
    if (focused)
      composer.querySelector('.agent-field [contenteditable=true]')?.focus({ preventScroll: true });
    done(value);
  }
  function dismiss() {
    if (!body.querySelector('[aria-busy=true]')) close();
  }
  header.append(element('strong', '', title), button(msg.createMode.cancel, Close, dismiss));
  dialog.onkeydown = (event) => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.stopPropagation();
      dismiss();
    }
  };
  dialog.append(header, body, error);
  composer.before(dialog);
  return { dialog, body, error, close };
}

export function askUser(ctx, { question, options = [] }, signal) {
  signal.throwIfAborted();
  return new Promise((resolve) => {
    const panel = ctx.requestPanel(msg.createMode.askUser, (answer) => {
      signal.removeEventListener('abort', cancel);
      resolve({ answer: answer ?? null });
    });
    const cancel = () => panel.close();
    signal.addEventListener('abort', cancel, { once: true });
    const form = element('form', 'cr-question');
    const prompt = element('strong', '', question);
    form.append(prompt);
    for (const [i, option] of options.entries()) {
      const choice = button(option, null, () => panel.close(option), option);
      choice.prepend(element('span', '', String(i + 1)));
      form.append(choice);
    }
    const row = element('div', '');
    const input = element('textarea', '');
    input.rows = 1;
    input.placeholder =
      locale === 'zh'
        ? options.length
          ? '或填写其他答案'
          : '输入你的回答'
        : options.length
          ? 'Or type another answer'
          : 'Your answer';
    input.setAttribute('aria-label', question);
    const send = button(msg.studio.send, Send);
    send.type = 'submit';
    send.disabled = true;
    input.oninput = () => {
      send.disabled = !input.value.trim();
      input.style.height = 'auto';
      input.style.height = input.scrollHeight + 'px';
    };
    input.onkeydown = (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      if (input.value.trim()) panel.close(input.value.trim());
    };
    row.append(input, send);
    form.append(row);
    panel.body.append(form);
    form.querySelector('button, textarea').focus({ preventScroll: true });
  });
}
