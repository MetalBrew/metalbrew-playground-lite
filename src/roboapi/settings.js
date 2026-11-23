import { createModelSettings } from '../studio/api-settings.js';
import { apiIndicator, button, pageHeading } from '../studio/panels.js';
import { createRoboAPI } from './api.js';

const storageKey = 'metalbrew.roboapi.api';
function loadRoboConfig() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    if (typeof value?.apiKey === 'string') return { apiKey: value.apiKey, model: typeof value.model === 'string' ? value.model : '' };
  } catch {}
  return { apiKey: '', model: '' };
}

export function createSettings(onSave, onBack, onLLMChange) {
  const page = document.createElement('div');
  page.className = 'robo-page robo-settings';
  page.innerHTML = pageHeading('配置 API') + `<form class="studio-body studio-settings">
    <div class="robo-settings-section"><h3>RoboAPI</h3><p>请在 <a href="https://platform.pokebot.com/" target="_blank" rel="noopener noreferrer">RoboAPI 控制台</a>获取 API key。</p></div>
    <label>API key<input type="password" name="roboKey" autocomplete="off" spellcheck="false" required></label>
    <label data-robo-model hidden>RoboAPI 模型<select name="roboModel"></select></label>
    <div class="studio-settings-actions" data-robo-test>${apiIndicator({ label: '尚未测试连接' })}${button('test-api', '测试')}</div>
    <p class="studio-api-status" role="status"></p>
    <div class="robo-settings-section" data-llm-section><h3>LLM（可选）</h3></div></form>`;
  const form = page.querySelector('form'), { roboKey, roboModel } = form.elements;
  const testRow = page.querySelector('[data-robo-test]');
  const test = testRow.querySelector('[data-studio="test-api"]');
  const health = form.querySelector('.studio-api-status'), roboModelField = page.querySelector('[data-robo-model]');
  const llm = createModelSettings({ onChange: onLLMChange, submit: '<button type="submit" class="studio-primary" formnovalidate>保存并返回</button>' });
  page.querySelector('[data-llm-section]').after(llm.fields);
  const save = form.querySelector('[type="submit"]');
  let saved = loadRoboConfig(), controller, verified = false;
  const read = () => ({ apiKey: roboKey.value.trim(), model: roboModel.value });
  const clientConfig = ({ apiKey, model }) => apiKey ? { client: createRoboAPI(apiKey), model } : null;
  function persist(value) {
    localStorage.setItem(storageKey, JSON.stringify(value));
    saved = value;
  }
  function setModels(ids, selected) {
    roboModel.replaceChildren(...ids.map((id) => new Option(id, id, false, id === selected)));
    roboModelField.hidden = !ids.length;
  }
  function refresh() {
    const loading = !!controller, hasKey = !!roboKey.value.trim();
    roboKey.disabled = roboModel.disabled = loading;
    test.disabled = loading || !hasKey;
    save.disabled = !hasKey;
    testRow.querySelector('.studio-api-indicator').outerHTML = apiIndicator({ loading, verified, label: loading ? '正在测试连接' : verified ? '连接可用' : '尚未测试连接' });
  }
  async function verify() {
    if (test.disabled) return;
    const { apiKey, model } = read();
    const request = controller = new AbortController(), signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
    health.textContent = ''; verified = false; refresh();
    try {
      const ids = await createRoboAPI(apiKey).models(signal);
      if (controller !== request) return;
      if (!ids.length) throw new Error('没有可用模型');
      setModels(ids, ids.includes(model) ? model : ids[0]);
      verified = true;
    } catch (error) { if (controller === request) health.textContent = error.message; }
    finally { if (controller === request) { controller = null; refresh(); } }
  }
  function cancel() { controller?.abort(); controller = null; refresh(); }
  roboKey.addEventListener('input', () => { verified = false; setModels([]); health.textContent = ''; refresh(); });
  test.addEventListener('click', () => void verify());
  page.querySelector('[data-studio="back"]').addEventListener('click', () => { cancel(); onBack(); });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (save.disabled) return;
    cancel();
    try { persist(read()); llm.save(); }
    catch (error) { health.textContent = error.message; return; }
    onSave(clientConfig(saved));
  });
  roboKey.value = saved.apiKey;
  setModels(saved.model ? [saved.model] : [], saved.model);
  refresh();
  return {
    page, focus: roboKey, open: llm.open,
    get config() { return clientConfig(saved); },
    rememberModel(model) { persist({ ...saved, model }); if (roboKey.value.trim() === saved.apiKey && !roboModel.value) setModels([model], model); },
    dispose() { cancel(); llm.dispose(); roboKey.value = ''; },
  };
}
