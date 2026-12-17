import { anySignal } from '../../abort.js';
import { msg } from '../../locales/index.js';
import { loadRoboConfig, observeDemoAPI, saveRoboConfig } from '../../authoring/api-config.js';
import { createModelSettings } from '../../authoring/api-settings.js';
import { apiIndicator, bindApiIndicator, button, pageHeading } from '../../authoring/panels.js';
import { apiKeyField, setModelOptions } from '../../authoring/model-fields.js';
import { createRoboAPI } from './api.js';

export function createSettings(onSave, onBack, onLLMChange, enhanceSelect) {
  const page = document.createElement('div');
  page.className = 'robo-page robo-settings';
  page.innerHTML = pageHeading(msg.common.settings, msg.replay.back) + `<form class="studio-body studio-settings">
    <div class="robo-settings-section"><h3>RoboAPI</h3><p>${msg.roboapi.keyPrefix} <a href="https://platform.pokebot.com/" target="_blank" rel="noopener noreferrer">${msg.roboapi.console}</a>${msg.roboapi.keySuffix}</p></div>
    ${apiKeyField('roboKey')}
    <label data-robo-model hidden>${msg.roboapi.model}<select name="roboModel"></select></label>
    <div class="studio-settings-actions" data-robo-test>${apiIndicator(msg.roboapi.connectionUntested)}${button('test-api', msg.roboapi.testConnection)}</div>
    <p class="studio-api-status" role="status"></p>
    <div class="robo-settings-section" data-llm-section><h3>${msg.roboapi.optionalLlm}</h3></div></form>`;
  const form = page.querySelector('form'), { roboKey, roboModel } = form.elements;
  const testRow = page.querySelector('[data-robo-test]');
  const indicator = bindApiIndicator(testRow);
  const test = testRow.querySelector('[data-studio="test-api"]');
  const health = form.querySelector('.studio-api-status'), roboModelField = page.querySelector('[data-robo-model]');
  const llm = createModelSettings({ onChange: onLLMChange, submit: `<button type="submit" class="primary" formnovalidate>${msg.common.save}</button>` });
  page.querySelector('[data-llm-section]').after(llm.fields);
  const save = form.querySelector('[type="submit"]');
  let controller, verified = false, failed = false;
  const read = () => ({ apiKey: roboKey.value.trim(), model: roboModel.value });
  const clientConfig = ({ apiKey, model }) => apiKey ? { client: createRoboAPI(apiKey), apiKey, model } : null;
  function setModels(ids, selected) {
    setModelOptions(roboModel, ids, selected);
    roboModelField.hidden = !ids.length;
  }
  function refresh() {
    const loading = !!controller, hasKey = !!roboKey.value.trim();
    roboKey.disabled = roboModel.disabled = loading;
    test.disabled = !hasKey;
    test.setAttribute('aria-disabled', String(loading || !hasKey));
    save.disabled = !hasKey;
    const state = loading ? 'loading' : failed ? 'error' : verified ? 'success' : 'idle';
    const label = loading ? msg.roboapi.testing : failed ? msg.roboapi.failedConnection : verified ? msg.roboapi.connected : msg.roboapi.connectionUntested;
    indicator(state, label);
  }
  async function verify() {
    if (controller || test.disabled) return;
    const { apiKey, model } = read();
    const request = controller = new AbortController(), signal = anySignal([request.signal, AbortSignal.timeout(20_000)]);
    health.textContent = ''; verified = failed = false; refresh();
    try {
      const ids = await createRoboAPI(apiKey).models(signal);
      if (controller !== request) return;
      if (!ids.length) throw new Error(msg.roboapi.modelsEmpty);
      setModels(ids, ids.includes(model) ? model : ids[0]);
      verified = true;
    } catch (error) { if (controller === request) { failed = true; health.textContent = error.message; } }
    finally { if (controller === request) { controller = null; refresh(); } }
  }
  function cancel() { controller?.abort(); controller = null; refresh(); }
  roboKey.addEventListener('input', () => { verified = failed = false; setModels([]); health.textContent = ''; refresh(); });
  test.addEventListener('click', () => void verify());
  page.querySelector('[data-studio="back"]').addEventListener('click', () => { cancel(); onBack(); });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (save.disabled) return;
    cancel();
    try { saveRoboConfig(read()); llm.save(); }
    catch (error) { health.textContent = error.message; return; }
    onSave();
  });
  function restore() {
    const saved = loadRoboConfig();
    roboKey.value = saved.apiKey;
    setModels(saved.model ? [saved.model] : [], saved.model);
    verified = failed = false; health.textContent = ''; cancel();
  }
  restore();
  enhanceSelect(roboModel);
  const unobserve = observeDemoAPI(restore);
  return {
    page, focus: roboKey, open: llm.open,
    get config() { return clientConfig(loadRoboConfig()); },
    rememberModel(apiKey, model) {
      const saved = loadRoboConfig();
      if (saved.apiKey !== apiKey || saved.model) return;
      saveRoboConfig({ apiKey, model });
      if (roboKey.value.trim() === apiKey && !roboModel.value) setModels([model], model);
    },
    dispose() { unobserve(); cancel(); llm.dispose(); roboKey.value = ''; },
  };
}
