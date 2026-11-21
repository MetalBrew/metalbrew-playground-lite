export function formatDirect({ duration, loop, tracks }) {
  const fields = JSON.stringify({ duration, loop, tracks }, null, 2);
  return fields.replace(/\[\n +(-?[\d.eE+-]+),\n +(-?[\d.eE+-]+)\n +\]/g, '[$1, $2]');
}

const number = '-?(?:0|[1-9]\\d*)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?';
const row = new RegExp(`^\\[\\s*${number}\\s*,\\s*${number}\\s*\\]$`);

export function countDirectRows(source, progress) {
  for (; progress.offset < source.length; progress.offset++) {
    const char = source[progress.offset];
    if (progress.quoted) {
      if (progress.escaped) progress.escaped = false;
      else if (char === '\\') progress.escaped = true;
      else if (char === '"') progress.quoted = false;
    } else if (char === '"') progress.quoted = true;
    else if (char === '[') {
      if (++progress.depth === 2) progress.row = progress.offset;
    } else if (char === ']') {
      if (progress.depth-- === 2 && row.test(source.slice(progress.row, progress.offset + 1))) progress.rows++;
    }
  }
  return progress.rows;
}
