const storageKey = 'metalbrew.playground.api';
const speechKey = 'metalbrew.playground.minimax';
const apiEvent = 'playground-api-config';
let temporary = {};
let redeemed = false;

export const modelConfigured = ({ baseUrl, apiKey, model }) =>
  [baseUrl, apiKey, model].every((value) => typeof value === 'string' && value.trim());
export const canRedeem = (config) => !redeemed && !modelConfigured(config);

function changed(models) {
  window.dispatchEvent(new CustomEvent(apiEvent, { detail: models }));
}

export function loadAPI() {
  if (temporary.llm) return { ...temporary.llm };
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {}
  return { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: '', ...saved?.llm };
}

export function saveAPI(llm, models) {
  if (temporary.llm) temporary.llm = llm;
  else localStorage.setItem(storageKey, JSON.stringify({ llm }));
  changed(models);
}

export const loadSpeechKey = () => temporary.speechKey ?? localStorage.getItem(speechKey)?.trim() ?? '';
export function saveSpeechKey(key) {
  if (temporary.speechKey != null) temporary.speechKey = key;
  else if (key) localStorage.setItem(speechKey, key);
  else localStorage.removeItem(speechKey);
}

export function applyGift({ llm, speechKey: speech, overwrite }, models) {
  if (overwrite) {
    if (llm) localStorage.setItem(storageKey, JSON.stringify({ llm }));
    if (speech) localStorage.setItem(speechKey, speech);
  }
  if (llm) temporary.llm = overwrite ? undefined : llm;
  if (speech) temporary.speechKey = overwrite ? undefined : speech;
  redeemed = true;
  changed(models);
  window.dispatchEvent(new Event('playground-gift'));
}

export const temporaryAPI = () => ({ llm: !!temporary.llm, speech: temporary.speechKey != null });

export function revokeGift() {
  temporary = {};
  changed();
}

export function resetAPI() {
  localStorage.removeItem(storageKey);
  localStorage.removeItem(speechKey);
  revokeGift();
}

export function observeAPI(change) {
  const storage = (event) => {
    if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) change();
  };
  window.addEventListener(apiEvent, change);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(apiEvent, change);
    window.removeEventListener('storage', storage);
  };
}
