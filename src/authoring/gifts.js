import { locale, msg } from '../locales/index.js';
import { applyGift, canRedeem } from './api-config.js';
import { giftProfile, isGiftCode } from './gift-format.js';
import { listModels, selectModel } from './api.js';

export async function giftRequest(body) {
  const response = await fetch('/api/gifts', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'X-Playground-Language': locale, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    throw Error(msg.gift.unavailable);
  });
  const value = await response.json();
  if (response.status === 409) throw Error(msg.gift.conflict);
  if (!response.ok || !value) throw Error(value?.error || msg.gift.unavailable);
  return value;
}

let redeeming = false;
export async function redeemGift(code, config, notify) {
  if (!isGiftCode(code) || !canRedeem(config)) return false;
  if (redeeming) {
    notify(msg.gift.busy);
    return;
  }
  redeeming = true;
  try {
    const result = await giftRequest({ code });
    const profile = giftProfile({ ...result.llm, speechKey: result.speechKey, overwrite: result.overwrite });
    const { llm } = profile;
    let models;
    if (llm && !llm.model) {
      models = await listModels(llm, AbortSignal.timeout(6000)).catch(() => null);
      llm.model = selectModel(models ? [...models.keys()].sort() : []);
    }
    try {
      applyGift(profile, models);
    } catch {
      notify(msg.gift.saveFailed);
      return false;
    }
    notify(
      (profile.overwrite ? msg.gift.saved : msg.gift.temporary) + (llm && !llm.model ? msg.gift.select : ''),
    );
    return true;
  } catch {
    return false;
  } finally {
    redeeming = false;
  }
}
