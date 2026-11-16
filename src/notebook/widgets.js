const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function tree(widget) {
  const { id, kind, description, value, disabled } = widget;
  const attrs = `data-widget="${escape(id)}" ${disabled ? 'disabled' : ''}`;
  let content;
  if (kind === 'VBox' || kind === 'HBox') content = widget.children.map(tree).join('');
  else if (kind === 'Button') content = `<button type="button" ${attrs}>${escape(description || value || '执行')}</button>`;
  else if (kind === 'Dropdown') content = `<label>${escape(description)}<select ${attrs}>${widget.options.map((option) => `<option ${option === value ? 'selected' : ''}>${escape(option)}</option>`).join('')}</select></label>`;
  else if (kind === 'Checkbox') content = `<label class="widget-checkbox"><span>${escape(description)}</span><input type="checkbox" role="switch" ${attrs} ${value ? 'checked' : ''}></label>`;
  else if (kind === 'Text') content = `<label>${escape(description)}<input type="text" value="${escape(value)}" ${attrs}></label>`;
  else if (kind.endsWith('Slider')) content = `<label>${escape(description)} <output>${escape(value)}</output><input type="range" min="${widget.min}" max="${widget.max}" step="${widget.step}" value="${value}" ${attrs}></label>`;
  else content = `<${kind === 'Output' ? 'pre' : 'span'}>${escape(description)}${escape(value)}</${kind === 'Output' ? 'pre' : 'span'}>`;
  return `<div class="python-widget widget-${kind}" data-widget-root="${escape(id)}">${content}</div>`;
}
export function createWidgets({ detail, send, busy }) {
  function event(event) {
    const element = event.target.closest('[data-widget]');
    if (!element || element.disabled) return;
    if (element.tagName === 'BUTTON' ? event.type !== 'click' : event.type !== 'change') return;
    if (busy()) return;
    const owner = element.closest('[data-widget-cell]');
    const value = element.type === 'checkbox' ? element.checked : element.type === 'range' ? Number(element.value) : element.value;
    send('widget', { widget: element.dataset.widget, cell: owner.dataset.widgetCell, event: element.tagName === 'BUTTON' ? 'click' : 'change', value });
  }
  detail.addEventListener('click', event); detail.addEventListener('change', event);
  return {
    update(bundle, cell) {
      if (bundle.clear_widgets) { detail.querySelectorAll('[data-widget-cell]').forEach((el) => el.remove()); return; }
      if (bundle.remove_cell_widgets) { detail.querySelectorAll('[data-widget-cell]').forEach((el) => { if (el.dataset.widgetCell === bundle.remove_cell_widgets) el.remove(); }); return; }
      const widget = bundle.widget || bundle.update_widget;
      if (!widget) return;
      const existing = [...detail.querySelectorAll('[data-widget-root]')].find((el) => el.dataset.widgetRoot === widget.id);
      if (existing) { existing.outerHTML = tree(widget); return; }
      if (!bundle.widget) return;
      const output = detail.querySelector(`[data-cell="${cell}"] .cell-output`);
      if (!output) return;
      output.hidden = false;
      const wrapper = document.createElement('div'); wrapper.dataset.widgetCell = cell; wrapper.innerHTML = tree(widget); output.append(wrapper);
    },
    dispose() { detail.removeEventListener('click', event); detail.removeEventListener('change', event); },
  };
}
export function renderBundle(data) {
  const wrapper = document.createElement('div'); wrapper.className = 'notebook-rich-output';
  const image = data['image/png'] || data['image/jpeg'];
  if (image) {
    const img = document.createElement('img'); img.alt = 'Python 输出图像'; img.src = `data:${data['image/png'] ? 'image/png' : 'image/jpeg'};base64,${image}`; wrapper.append(img);
  } else if (data['text/html']) {
    const source = new DOMParser().parseFromString(data['text/html'], 'text/html');
    const allowed = new Set(['TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'CAPTION', 'P', 'SPAN', 'STRONG', 'EM', 'CODE', 'PRE', 'BR']);
    function copy(node, target) {
      if (node.nodeType === Node.TEXT_NODE) { target.append(document.createTextNode(node.textContent)); return; }
      if (node.nodeType !== Node.ELEMENT_NODE || ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT'].includes(node.tagName)) return;
      const next = allowed.has(node.tagName) ? document.createElement(node.tagName.toLowerCase()) : target;
      if (next !== target) target.append(next);
      node.childNodes.forEach((child) => copy(child, next));
    }
    source.body.childNodes.forEach((node) => copy(node, wrapper));
  } else { const text = document.createElement('pre'); text.textContent = data['text/plain'] ?? ''; wrapper.append(text); }
  return wrapper;
}
