export const giftNoteLimit = 160;
export const isGiftCode = (value) =>
  typeof value === 'string' && value.length === 5 && !/[^\x00-\x7f]/.test(value);

export function giftProfile({ baseUrl, apiKey, model = '', speechKey, overwrite }) {
  const valid = (text, max) => typeof text === 'string' && text.length <= max && !/[^!-~]/.test(text);
  if (
    typeof overwrite !== 'boolean' ||
    (!apiKey && !speechKey) ||
    !valid(apiKey ?? '', 512) ||
    !valid(speechKey ?? '', 512) ||
    !valid(model, 256)
  )
    throw Error('Invalid key or model');
  const profile = { overwrite };
  if (apiKey) {
    if (typeof baseUrl !== 'string' || /[?#\s]/.test(baseUrl)) throw Error('Invalid Base URL');
    const url = new URL(baseUrl);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      url.href.length > 1024
    )
      throw Error('Invalid Base URL');
    profile.llm = { baseUrl: url.href.replace(/\/+$/, ''), apiKey, model };
  }
  if (speechKey) profile.speechKey = speechKey;
  return profile;
}

export function displayCode(code, chat = false) {
  if (!/[\x00-\x20\x7f]/.test(code) && !(chat && /^[/@$]/.test(code))) return code;
  return code.replace(
    /[\\\x00-\x20\x7f]|^[/@$]/g,
    (char) => '\\x' + char.charCodeAt(0).toString(16).padStart(2, '0'),
  );
}
export const decodeCode = (code) =>
  code.length <= 5 || code.length > 20
    ? code
    : code.replace(/\\x([0-7][\da-f])/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
