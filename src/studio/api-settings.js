import { observeDemoAPI } from '../api-config.js';
import { listModels, loadAPI, saveAPI, testModel } from './api.js';
import { apiIndicator, button } from './panels.js';

export function createModelSettings({ onChange = () => {}, submit = '' } = {}) {
  const fields = document.createElement('div');
  fields.className = 'studio-model-settings';
  fields.innerHTML = `<label>Base URL<input type="url" name="baseUrl" placeholder="https://api.openai.com/v1" required></label><label>API key<input type="password" name="apiKey" placeholder="输入 API Key" autocomplete="off" required></label><label>模型<select name="model" size="4" aria-label="选择模型"></select></label><div class="studio-settings-actions">${apiIndicator({ label: '尚未测试模型' })}${button('test-api', '测试')}${submit}</div><p class="studio-api-status" role="status"></p>`;
  const baseUrl = fields.querySelector('[name="baseUrl"]'), apiKey = fields.querySelector('[name="apiKey"]'), model = fields.querySelector('[name="model"]');
  const status = fields.querySelector('.studio-api-status'), test = fields.querySelector('[data-studio="test-api"]');
  let timer, request, loading, verified = false;
  const read = () => ({ baseUrl: baseUrl.value.trim(), apiKey: apiKey.value.trim(), model: model.value });
  const persist = (config = read()) => { saveAPI(config); onChange(); };
  function showModels(ids, selected) {
    if (ids.length) model.replaceChildren(...ids.map((id) => new Option(id, id, false, id === selected)));
    else {
      const option = new Option('输入 Key 后自动获取模型', '', true, true);
      option.disabled = true; model.replaceChildren(option);
    }
  }
  function update() {
    const label = loading === 'list' ? '正在获取模型' : loading === 'test' ? '正在测试模型' : verified ? '模型可用' : '尚未测试模型';
    fields.querySelector('.studio-api-indicator').outerHTML = apiIndicator({ loading: !!loading, verified, label });
    test.disabled = loading === 'test';
  }
  function cancel() { clearTimeout(timer); request?.abort(); request = null; loading = null; }
  function run(kind, config, action) {
    cancel();
    const current = request = new AbortController();
    loading = kind; status.textContent = ''; update();
    return action(config, AbortSignal.any([current.signal, AbortSignal.timeout(20_000)])).then((result) => {
      if (current !== request) return;
      if (kind === 'test') { verified = true; return; }
      const selected = read().model;
      const next = result.includes(selected) ? selected : result[0] || '';
      if (next !== selected) verified = false;
      showModels(result, next); persist();
    }).catch((error) => {
      if (current === request) status.textContent = error.message;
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
    verified = false; status.textContent = '';
    if (target === model) {
      if (loading === 'test') cancel();
    } else {
      cancel(); timer = setTimeout(refreshModels, 650);
    }
    persist(); update();
  });
  test.addEventListener('click', () => {
    const config = read();
    if (!config.baseUrl || !config.apiKey || !config.model) { status.textContent = '请填写 API Key 并选择模型'; return; }
    verified = false; void run('test', config, testModel);
  });
  function restore(config) {
    baseUrl.value = config.baseUrl;
    apiKey.value = config.apiKey;
    showModels(config.model ? [config.model] : [], config.model);
  }
  function reload() {
    cancel(); restore(loadAPI()); verified = false; status.textContent = ''; update(); onChange();
  }
  restore(loadAPI());
  const unobserve = observeDemoAPI(reload);
  return {
    fields,
    save: () => persist(),
    open() {
      const config = loadAPI(), current = read();
      if (Object.keys(current).some((key) => current[key] !== config[key])) {
        cancel(); restore(config); verified = false; status.textContent = ''; update();
      }
      if (!loading) refreshModels();
    },
    dispose() { unobserve(); cancel(); apiKey.value = ''; },
  };
}
