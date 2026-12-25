export function fromBase64(value, strict = false) {
  if (Uint8Array.fromBase64) {
    if (!strict) return Uint8Array.fromBase64(value);
    const padded = value.padEnd(Math.ceil(value.length / 4) * 4, '=');
    try {
      return Uint8Array.fromBase64(padded, { lastChunkHandling: 'strict' });
    } catch (cause) {
      throw Error('Invalid base64 padding', { cause });
    }
  }
  const raw = atob(value);
  if (strict && btoa(raw).replace(/=+$/, '') !== value.replace(/=+$/, '')) throw Error('Invalid padding');
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export function toBase64(value) {
  const bytes = ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : new Uint8Array(value);
  if (bytes.toBase64) return bytes.toBase64();
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}
