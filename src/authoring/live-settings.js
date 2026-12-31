import { locale } from '../locales/index.js';
import { liveBase, loadLive, saveLive } from './api-config.js';
import { apiKeyField } from './model-fields.js';

export function createLiveSettings() {
  const fields = document.createElement('div');
  const zh = locale === 'zh';
  fields.className = 'studio-tts';
  fields.innerHTML = `<strong>OpenAI · GPT-Live</strong>
    <label>Base URL<input readonly value="${liveBase}"></label>
    <label>${zh ? '实时模型' : 'Live model'}<input name="liveModel" placeholder="gpt-live-1.2" spellcheck="false"></label>
    ${apiKeyField('liveKey', 'OpenAI')}
    <p>${zh ? '角色工作室使用独立的 OpenAI 密钥，保存在本浏览器。开始语音时才会连接，摄像头单独开启。' : 'Roleplay uses a separate OpenAI key stored in this browser. Connect with the microphone button. Camera sharing is optional.'}</p>`;
  const model = fields.querySelector('[name=liveModel]');
  const key = fields.querySelector('[name=liveKey]');
  fields.oninput = () => saveLive({ model: model.value.trim(), apiKey: key.value.trim() });
  return {
    fields,
    open() {
      const config = loadLive();
      model.value = config.model;
      key.value = config.apiKey;
    },
    dispose() {
      fields.oninput = null;
    },
  };
}
