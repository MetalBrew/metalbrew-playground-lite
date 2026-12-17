import { anySignal } from '../abort.js';
import { msg } from '../locales/index.js';
import { observeDemoAPI } from './api-config.js';
import { listModels, selectModel, loadAPI, saveAPI, testModel } from './api.js';
import { apiIndicator, bindApiIndicator, button } from './panels.js';
import { apiKeyField, setModelOptions } from './model-fields.js';

export function createModelSettings({ onChange = () => {}, submit = '', capability } = {}) {
  const fields = document.createElement('div');
  fields.className = 'studio-model-settings';
  fields.innerHTML = `<label>Base URL<input type="url" name="baseUrl" placeholder="https://api.openai.com/v1" required></label>${apiKeyField('apiKey', msg.api.key)}<label>${msg.common.model}<select name="model" size="4" aria-label="${msg.api.select}"></select></label><div class="studio-settings-actions">${apiIndicator(msg.api.untested)}${button('test-api', msg.api.test)}${submit}</div><p class="studio-api-status" role="status"></p>`;
  const baseUrl = fields.querySelector('[name="baseUrl"]'), apiKey = fields.querySelector('[name="apiKey"]'), model = fields.querySelector('[name="model"]');
  const status = fields.querySelector('.studio-api-status'), test = fields.querySelector('[data-studio="test-api"]');
  const indicator = bindApiIndicator(fields);
  let probe, result;
  function showCapability(state) {
    if (!result) return;
    result.dataset.state = state;
    result.textContent = capability.labels[state];
  }
  if (capability) {
    const row = document.createElement('div');
    row.className = 'studio-capability';
    row.textContent = capability.label;
    result = document.createElement('output');
    row.append(result);
    fields.querySelector('.studio-settings-actions').before(row);
    showCapability('idle');
  }
  function resetCapability() {
    probe?.abort(); probe = undefined;
    showCapability('idle');
  }
  async function checkCapability(config) {
    resetCapability();
    const current = probe = new AbortController();
    showCapability('checking');
    try {
      const state = await capability.check(config, anySignal([current.signal, AbortSignal.timeout(25_000)]));
      if (current === probe) showCapability(state);
    } catch {
      if (current === probe) showCapability('unknown');
    }
  }
  let timer, request, loading, verified = false, failed = false;
  const read = () => ({ baseUrl: baseUrl.value.trim(), apiKey: apiKey.value.trim(), model: model.value });
  const persist = (config = read()) => { saveAPI(config); onChange(); };
  const showModels = (ids, selected) => setModelOptions(model, ids, selected, msg.api.automatic);
  function update() {
    const state = loading ? 'loading' : failed ? 'error' : verified ? 'success' : 'idle';
    const label = loading === 'list' ? msg.api.fetching : loading === 'test' ? msg.api.testing : failed ? msg.api.failed : verified ? msg.api.available : msg.api.untested;
    indicator(state, label);
    test.setAttribute('aria-disabled', String(loading === 'test'));
  }
  function cancel() { clearTimeout(timer); request?.abort(); request = null; loading = null; }
  function run(kind, config, action) {
    cancel();
    const current = request = new AbortController();
    loading = kind; failed = false; status.textContent = ''; update();
    return action(config, anySignal([current.signal, AbortSignal.timeout(20_000)])).then((result) => {
      if (current !== request) return;
      if (kind === 'test') { verified = true; return; }
      const selected = model.value;
      const next = result.includes(selected) ? selected : selectModel(result);
      if (next !== selected) { verified = false; resetCapability(); }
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
    resetCapability(); verified = failed = false; status.textContent = '';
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
    if (capability) void checkCapability(config);
    verified = false; void run('test', config, testModel);
  });
  function restore(config) {
    cancel(); resetCapability();
    verified = failed = false; status.textContent = ''; update();
    baseUrl.value = config.baseUrl;
    apiKey.value = config.apiKey;
    showModels(config.model ? [config.model] : [], config.model);
  }
  restore(loadAPI());
  const unobserve = observeDemoAPI(() => { restore(loadAPI()); onChange(); });
  return {
    fields,
    save: () => persist(),
    open() {
      const config = loadAPI(), current = read();
      if (Object.keys(current).some((key) => current[key] !== config[key])) restore(config);
      if (!loading) refreshModels();
    },
    dispose() { unobserve(); cancel(); resetCapability(); apiKey.value = ''; },
  };
}
