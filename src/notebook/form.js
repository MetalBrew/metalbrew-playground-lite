import { pythonLiteral } from './directives.js';

export function renderSourceForm(form, editor, { params, markdown }, renderMarkdown, onParamChange) {
  form.hidden = !params.length && !markdown;
  const fields = document.createElement('div');
  fields.className = 'notebook-form-fields';
  let group, previousLayout;
  for (const param of params) {
    const label = document.createElement('label');
    const field = document.createElement('div');
    const input = document.createElement(param.choices ? 'select' : 'input');
    field.className = 'notebook-param';
    input.id = `param-${form.closest('[data-cell]').dataset.cell}-${param.name}`;
    label.htmlFor = input.id;
    label.textContent = param.label || param.name;
    field.append(label);
    if (param.choices) {
      param.choices.forEach((value, i) => input.add(new Option(String(value), i)));
      input.selectedIndex = param.choices.indexOf(param.current);
    } else {
      input.type =
        { boolean: 'checkbox', date: 'date', number: 'number', integer: 'number', slider: 'range' }[
          param.type
        ] || 'text';
      if (param.type === 'boolean') {
        field.classList.add('notebook-param-switch');
        input.setAttribute('role', 'switch');
        input.checked = param.current;
      } else input.value = param.current;
      if (input.type === 'number' || input.type === 'range') {
        if (Number.isFinite(param.min)) input.min = param.min;
        if (Number.isFinite(param.max)) input.max = param.max;
        input.step =
          Number.isFinite(param.step) && param.step > 0 ? param.step : param.type === 'integer' ? 1 : 'any';
        input.value = param.current;
      }
    }
    if (input.type === 'range') {
      field.classList.add('notebook-param-range');
      const output = document.createElement('output');
      output.textContent = input.value;
      output.setAttribute('for', input.id);
      field.append(output);
      input.oninput = () => {
        output.textContent = input.value;
      };
    }
    input.onchange = () => {
      const value = param.choices
        ? param.choices[input.selectedIndex]
        : param.type === 'boolean'
          ? input.checked
          : ['number', 'integer', 'slider'].includes(param.type)
            ? input.valueAsNumber
            : input.value;
      if (
        value === undefined ||
        !input.checkValidity() ||
        (typeof value === 'number' && !Number.isFinite(value))
      ) {
        input.value = param.current;
        return;
      }
      if (value === param.current) return;
      const focused =
        input === document.activeElement ||
        input.closest('.select-control')?.contains(document.activeElement);
      editor.dispatch({ changes: { from: param.from, to: param.to, insert: pythonLiteral(value) } });
      onParamChange();
      if (focused)
        queueMicrotask(() => {
          const replacement = document.getElementById(input.id);
          (replacement?.closest('.select-control')?.querySelector('.select-trigger') || replacement)?.focus({
            preventScroll: true,
          });
        });
    };
    field.append(input);
    const layout = input.type === 'checkbox' ? 'switch' : input.type === 'range' ? 'range' : 'stacked';
    if (layout !== previousLayout) {
      group = document.createElement('div');
      group.className = 'notebook-form-group';
      fields.append(group);
      previousLayout = layout;
    }
    group.append(field);
  }
  form.replaceChildren();
  if (markdown) {
    const prose = document.createElement('div');
    prose.className = 'notebook-markdown';
    prose.innerHTML = renderMarkdown(markdown);
    form.append(prose);
  }
  if (params.length) form.append(fields);
}
