import { msg } from '../../../locales/index.js';
import { apiKeyField } from '../../../authoring/model-fields.js';
import { apiIndicator, bindApiIndicator, button } from '../../../authoring/panels.js';
import { soundBlob } from './store.js';

const storageKey = 'metalbrew.playground.minimax';
export function loadSpeechKey() {
  return localStorage.getItem(storageKey)?.trim() ?? '';
}

export function createSpeechSettings() {
  const fields = document.createElement('details');
  fields.className = 'studio-tts';
  fields.innerHTML = `<summary>${msg.speech.advanced}<small></small></summary>
    <p>${msg.speech.advancedHint}</p>
    ${apiKeyField('minimaxKey', msg.speech.optional)}
    <div class="studio-settings-actions">${apiIndicator(msg.speech.untested)}${button('test-tts', msg.speech.preview)}</div>
    <audio controls hidden></audio><p class="studio-api-status" role="status"></p>`;
  const input = fields.querySelector('input'), test = fields.querySelector('button');
  const mode = fields.querySelector('small'), audio = fields.querySelector('audio');
  const status = fields.querySelector('.studio-api-status'), indicator = bindApiIndicator(fields);
  input.required = false;
  let request, url;
  function reset() {
    request?.abort();
    request = null;
    if (url) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audio.hidden = true;
      URL.revokeObjectURL(url);
      url = null;
    }
    const active = !!input.value.trim();
    test.disabled = !active;
    mode.textContent = active ? 'MiniMax Speech 2.8 HD' : msg.speech.local;
    status.textContent = '';
    indicator('idle', msg.speech.untested);
  }
  input.oninput = () => {
    const key = input.value.trim();
    if (key) localStorage.setItem(storageKey, key);
    else localStorage.removeItem(storageKey);
    reset();
  };
  test.onclick = async () => {
    reset();
    const current = request = new AbortController();
    const key = input.value.trim();
    test.disabled = true;
    indicator('loading', msg.speech.testing);
    try {
      const { synthesizeMinimax } = await import('./minimax.js');
      const result = await synthesizeMinimax([{ text: msg.speech.sampleText, emotion: 'happy' }], key, current.signal);
      if (current !== request) return;
      url = URL.createObjectURL(soundBlob(result.audio));
      audio.src = url;
      audio.hidden = false;
      const { lines: [line], sampleCount, sampleRate } = result.meta;
      indicator('success', msg.speech.generated((sampleCount / sampleRate).toFixed(2), line.words.length || line.sentences.length));
      audio.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      if (current !== request) return;
      indicator('error', msg.api.failed);
      status.textContent = error.message;
    } finally {
      if (current === request) { request = null; test.disabled = false; }
    }
  };
  fields.ontoggle = () => { if (!fields.open) reset(); };
  return {
    fields,
    open() { input.value = loadSpeechKey(); reset(); },
    close() { input.value = ''; reset(); },
  };
}
