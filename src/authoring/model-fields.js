export const apiKeyField = (name, placeholder = '') =>
  `<label>API Key<input type="password" name="${name}" placeholder="${placeholder}" autocomplete="off" spellcheck="false" required></label>`;

export function setModelOptions(select, models, selected, emptyLabel) {
  const options = models.map((id) => new Option(id, id, false, id === selected));
  if (!options.length && emptyLabel !== undefined) {
    const option = new Option(emptyLabel, '', true, true);
    option.disabled = true;
    options.push(option);
  }
  select.replaceChildren(...options);
}
