import { anySignal } from '../../abort.js';
import { msg } from '../../locales/index.js';
import { loadRoboConfig, saveRoboConfig } from '../../authoring/api-config.js';
import { apiIndicator, bindApiIndicator, button } from '../../authoring/panels.js';
import { apiKeyField, setModelOptions } from '../../authoring/model-fields.js';
import { createRoboAPI } from './api.js';

export function createRoboSettings() {
  const fields = document.createElement('div');
  fields.innerHTML = `<p>${msg.roboapi.keyPrefix} <a href="https://platform.pokebot.com/" target="_blank" rel="noopener noreferrer">${msg.roboapi.console}</a>${msg.roboapi.keySuffix}</p>
    ${apiKeyField('roboKey')}
    <label data-robo-model hidden>${msg.roboapi.model}<select name="roboModel"></select></label>
    <div class="studio-settings-actions" data-robo-test>${apiIndicator(msg.roboapi.connectionUntested)}${button('test-api', msg.roboapi.testConnection)}</div>
    <p class="studio-api-status" role="status"></p>`;
  const roboKey = fields.querySelector('input'), roboModel = fields.querySelector('select');
  const testRow = fields.querySelector('[data-robo-test]');
  const indicator = bindApiIndicator(testRow);
  const test = testRow.querySelector('[data-studio="test-api"]');
  const health = fields.querySelector('.studio-api-status'), roboModelField = fields.querySelector('[data-robo-model]');
  let controller, verified = false, failed = false;
  const read = () => ({ apiKey: roboKey.value.trim(), model: roboModel.value });
  function setModels(ids, selected) {
    setModelOptions(roboModel, ids, selected);
    roboModelField.hidden = !ids.length;
  }
  function refresh() {
    const loading = !!controller, hasKey = !!roboKey.value.trim();
    roboKey.disabled = roboModel.disabled = loading;
    test.disabled = !hasKey;
    test.setAttribute('aria-disabled', String(loading || !hasKey));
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
      saveRoboConfig(read());
      verified = true;
    } catch (error) { if (controller === request) { failed = true; health.textContent = error.message; } }
    finally { if (controller === request) { controller = null; refresh(); } }
  }
  roboKey.oninput = () => {
    verified = failed = false;
    setModels([]);
    health.textContent = '';
    saveRoboConfig(read());
    refresh();
  };
  roboModel.onchange = () => saveRoboConfig(read());
  test.onclick = verify;
  return {
    fields,
    open() {
      const saved = loadRoboConfig();
      roboKey.value = saved.apiKey;
      setModels(saved.model ? [saved.model] : [], saved.model);
      refresh();
    },
    dispose() { controller?.abort(); controller = null; roboKey.value = ''; },
  };
}
