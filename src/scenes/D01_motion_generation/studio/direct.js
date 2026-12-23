export function formatDirect({ duration, loop, tracks }) {
  const fields = JSON.stringify({ duration, loop, tracks }, null, 2);
  return fields.replace(/\[\n +(-?[\d.eE+-]+),\n +(-?[\d.eE+-]+)\n +\]/g, '[$1, $2]');
}
