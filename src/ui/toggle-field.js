export function toggleField(name, label, { icon = '', checked = false } = {}) {
  return `<label class="toggle-field" data-feature-title="${label}">${icon}<span>${label}</span><input name="${name}" type="checkbox" aria-label="${label}" ${checked ? 'checked' : ''}><span class="toggle-field-mark" aria-hidden="true"></span></label>`;
}

export function switchInput(name, checked) {
  return `<input name="${name}" type="checkbox" role="switch" ${checked ? 'checked' : ''}>`;
}
