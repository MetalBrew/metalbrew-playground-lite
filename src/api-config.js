const storageKey = 'metalbrew.playground.api';
const legacyLLMKey = 'metalbrew.studio.api';
const legacyRoboKey = 'metalbrew.roboapi.api';
const demoAPIEvent = 'playground-demo-api-config';

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); }
  catch { return null; }
}
function readConfigs() {
  const saved = read(storageKey);
  const llm = saved?.llm ?? read(legacyLLMKey);
  const robo = saved?.robo ?? read(legacyRoboKey);
  return {
    llm: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: '', ...llm },
    robo: typeof robo?.apiKey === 'string'
      ? { apiKey: robo.apiKey, model: typeof robo.model === 'string' ? robo.model : '' }
      : { apiKey: '', model: '' },
  };
}
function writeConfigs(config) {
  localStorage.setItem(storageKey, JSON.stringify(config));
  localStorage.removeItem(legacyLLMKey);
  localStorage.removeItem(legacyRoboKey);
}
export const loadAPI = () => readConfigs().llm;
export const saveAPI = (llm) => writeConfigs({ ...readConfigs(), llm });
export const loadRoboConfig = () => readConfigs().robo;
export const saveRoboConfig = (robo) => writeConfigs({ ...readConfigs(), robo });

export function saveDemoAPI(config) {
  writeConfigs(config);
  window.dispatchEvent(new Event(demoAPIEvent));
}
export function observeDemoAPI(change) {
  const storage = (event) => { if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) change(); };
  window.addEventListener(demoAPIEvent, change);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(demoAPIEvent, change);
    window.removeEventListener('storage', storage);
  };
}
