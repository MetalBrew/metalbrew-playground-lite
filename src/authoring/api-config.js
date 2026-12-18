const storageKey = 'metalbrew.playground.api';
const apiEvent = 'playground-api-config';

function readConfigs() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); }
  catch { saved = null; }
  const { llm, robo } = saved ?? {};
  return {
    llm: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: '', ...llm },
    robo: typeof robo?.apiKey === 'string'
      ? { apiKey: robo.apiKey, model: typeof robo.model === 'string' ? robo.model : '' }
      : { apiKey: '', model: '' },
  };
}
function writeConfigs(config, models) {
  localStorage.setItem(storageKey, JSON.stringify(config));
  window.dispatchEvent(new CustomEvent(apiEvent, { detail: models }));
}
export const loadAPI = () => readConfigs().llm;
export const saveAPI = (llm, models) => writeConfigs({ ...readConfigs(), llm }, models);
export const loadRoboConfig = () => readConfigs().robo;
export const saveRoboConfig = (robo) => writeConfigs({ ...readConfigs(), robo });

export function resetAPI() {
  localStorage.removeItem(storageKey);
  localStorage.removeItem(speechKey);
  window.dispatchEvent(new Event(apiEvent));
}

const speechKey = 'metalbrew.playground.minimax';
export const loadSpeechKey = () => localStorage.getItem(speechKey)?.trim() ?? '';
export function saveSpeechKey(key) {
  if (key) localStorage.setItem(speechKey, key);
  else localStorage.removeItem(speechKey);
}

export function saveDemoAPI(config) {
  writeConfigs(config);
}
export function observeAPI(change) {
  const storage = (event) => { if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) change(); };
  window.addEventListener(apiEvent, change);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(apiEvent, change);
    window.removeEventListener('storage', storage);
  };
}
