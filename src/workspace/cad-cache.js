export const maxMeshBytes = 128 * 1024 * 1024;

export function sourceStamp(bytes) {
  let a = 0x811c9dc5,
    b = 5381;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 16777619);
    b = Math.imul(b, 33) ^ bytes[i];
  }
  return [bytes.length, a >>> 0, b >>> 0].join('-');
}

export async function readMesh(data, stamp) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader(),
    decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0,
    text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxMeshBytes) throw Error('CAD mesh exceeds 128 MiB');
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const end = text.indexOf('\n');
    if (!text.startsWith('# ') || end < 0) return;
    const meta = JSON.parse(text.slice(2, end));
    if (meta.stamp !== stamp) return;
    const { vertices, triangles, min, max } = meta;
    return { text: text.slice(end + 1), vertices, triangles, min, max };
  } finally {
    await reader.cancel().catch(() => {});
  }
}
