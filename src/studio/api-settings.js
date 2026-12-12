import { msg } from '../language.js';
import { observeDemoAPI } from '../api-config.js';
import { listModels, loadAPI, saveAPI, testModel } from './api.js';
import { apiIndicator, button, updateApiIndicator } from './panels.js';

export function createModelSettings({ onChange = () => {}, submit = '' } = {}) {
  const fields = document.createElement('div');
  fields.className = 'studio-model-settings';
  fields.innerHTML = `<label>Base URL<input type="url" name="baseUrl" placeholder="https://api.openai.com/v1" required></label><label>API Key<input type="password" name="apiKey" placeholder="${msg.api.key}" autocomplete="off" required></label><label>${msg.common.model}<select name="model" size="4" aria-label="${msg.api.select}"></select></label><div class="studio-settings-actions">${apiIndicator(msg.api.untested)}${button('test-api', msg.api.test)}${submit}</div><p class="studio-api-status" role="status"></p>`;
  const baseUrl = fields.querySelector('[name="baseUrl"]'), apiKey = fields.querySelector('[name="apiKey"]'), model = fields.querySelector('[name="model"]');
  const status = fields.querySelector('.studio-api-status'), test = fields.querySelector('[data-studio="test-api"]');
  let timer, request, loading, verified = false, failed = false;
  const read = () => ({ baseUrl: baseUrl.value.trim(), apiKey: apiKey.value.trim(), model: model.value });
  const persist = (config = read()) => { saveAPI(config); onChange(); };
  function showModels(ids, selected) {
    if (ids.length) model.replaceChildren(...ids.map((id) => new Option(id, id, false, id === selected)));
    else {
      const option = new Option(msg.api.automatic, '', true, true);
      option.disabled = true; model.replaceChildren(option);
    }
  }
  function update() {
    const state = loading ? 'loading' : failed ? 'error' : verified ? 'success' : 'idle';
    const label = loading === 'list' ? msg.api.fetching : loading === 'test' ? msg.api.testing : failed ? msg.api.failed : verified ? msg.api.available : msg.api.untested;
    updateApiIndicator(fields.querySelector('.studio-api-indicator'), state, label);
    test.setAttribute('aria-disabled', String(loading === 'test'));
  }
  function cancel() { clearTimeout(timer); request?.abort(); request = null; loading = null; }
  function run(kind, config, action) {
    cancel();
    const current = request = new AbortController();
    loading = kind; failed = false; status.textContent = ''; update();
    return action(config, AbortSignal.any([current.signal, AbortSignal.timeout(20_000)])).then((result) => {
      if (current !== request) return;
      if (kind === 'test') { verified = true; return; }
      const selected = read().model;
      const next = result.includes(selected) ? selected : result[0] || '';
      if (next !== selected) verified = false;
      showModels(result, next); persist();
    }).catch((error) => {
      if (current === request) { failed = true; status.textContent = error.message; }
    }).finally(() => {
      if (current === request) { request = null; loading = null; update(); }
    });
  }
  function refreshModels() {
    const config = read();
    if (config.baseUrl && config.apiKey) void run('list', config, listModels);
  }
  fields.addEventListener('input', ({ target }) => {
    if (![baseUrl, apiKey, model].includes(target)) return;
    verified = failed = false; status.textContent = '';
    if (target === model) {
      if (loading === 'test') cancel();
    } else {
      cancel(); timer = setTimeout(refreshModels, 650);
    }
    persist(); update();
  });
  test.addEventListener('click', () => {
    if (loading === 'test') return;
    if (!baseUrl.reportValidity() || !apiKey.reportValidity()) return;
    const config = read();
    if (!config.model) { status.textContent = msg.api.selectRequired; model.focus(); return; }
    verified = false; void run('test', config, testModel);
  });
  function restore(config) {
    baseUrl.value = config.baseUrl;
    apiKey.value = config.apiKey;
    showModels(config.model ? [config.model] : [], config.model);
  }
  function reload() {
    cancel(); restore(loadAPI()); verified = failed = false; status.textContent = ''; update(); onChange();
  }
  restore(loadAPI());
  const unobserve = observeDemoAPI(reload);
  return {
    fields,
    save: () => persist(),
    open() {
      const config = loadAPI(), current = read();
      if (Object.keys(current).some((key) => current[key] !== config[key])) {
        cancel(); restore(config); verified = failed = false; status.textContent = ''; update();
      }
      if (!loading) refreshModels();
    },
    dispose() { unobserve(); cancel(); apiKey.value = ''; },
  };
}
