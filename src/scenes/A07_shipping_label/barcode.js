const patterns = (`212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112`).split(' ').map((pattern) => Array.from(pattern, Number));
export const docket = 'ARC-1121-07';
export const waybill = 'MBX-HGH-042731';
export const barcodeBounds = [.509, .268, .969, .718];
export const fanCount = 49;
function checksum(values) { return values.reduce((sum, value, i) => sum + value * Math.max(1, i), 0) % 103; }
const symbols = [104, ...Array.from(waybill, (c) => c.charCodeAt(0) - 32)];
const bars = [10, ...[...symbols, checksum(symbols), 106].flatMap((symbol) => patterns[symbol]), 10];
const modules = bars.reduce((sum, width) => sum + width, 0);
const ink = new Uint8Array(modules);
let offset = 0;
for (const [i, width] of bars.entries()) {
  if (i % 2) ink.fill(1, offset, offset + width);
  offset += width;
}
export function barcodeInk(u, v) {
  const [a, b, c, d] = barcodeBounds;
  return v >= b && v <= d && u >= a && u < c ? ink[Math.floor((u - a) * modules / (c - a))] : 0;
}

export function decodeScan(samples) {
  if (samples.length < 2) return null;
  const [u0, v0, u1, v1] = barcodeBounds;
  const points = samples[0][0] > samples.at(-1)[0] ? samples.toReversed() : samples;
  if (points[0][0] > u0 || points.at(-1)[0] < u1) return null;
  let cursor = 0, run = 0, last = 0;
  const runs = [];
  for (let i = 0; i < modules * 8; i++) {
    const u = u0 + (u1 - u0) * (i + .5) / (modules * 8);
    while (cursor + 1 < points.length - 1 && points[cursor + 1][0] < u) cursor++;
    const [a, b] = [points[cursor], points[cursor + 1]];
    if (b[0] <= a[0] || u < a[0] || u > b[0]) return null;
    const v = a[1] + (b[1] - a[1]) * (u - a[0]) / (b[0] - a[0]);
    if (v < v0 || v > v1) return null;
    const bit = barcodeInk(u, v);
    if (bit !== last) { runs.push(run / 8); run = 0; last = bit; }
    run++;
  }
  if (last || runs[0] < 9 || run < 72) return null;
  const payload = runs.slice(1);
  if (payload.length < 25 || (payload.length - 7) % 6 !== 0) return null;
  const matches = (value, i) => patterns[value].every((width, j) => Math.abs(width - payload[i + j]) < .45);
  if (!matches(106, payload.length - 7)) return null;
  const decoded = [];
  for (let i = 0; i < payload.length - 7; i += 6) {
    const value = patterns.findIndex((_, value) => value < 106 && matches(value, i));
    if (value < 0) return null;
    decoded.push(value);
  }
  const check = decoded.pop();
  if (decoded[0] !== 104 || check !== checksum(decoded) || decoded.slice(1).some((n) => n > 94)) return null;
  return decoded.slice(1).map((n) => String.fromCharCode(n + 32)).join('');
}

export function printLabel(ctx) {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = '#faf9f4'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ffb85c'; ctx.fillRect(0, 0, w * .057, h);
  ctx.fillStyle = '#172632';
  ctx.font = `bold ${h * .092}px sans-serif`;
  ctx.fillText('METALBREW  /  PARCEL LAB', w * .084, h * .18);
  ctx.font = `${h * .079}px sans-serif`;
  ctx.fillText('ARCHIVE COPY · 07', w * .084, h * .38);
  ctx.fillText('DEMO SHIPMENT   /   HANGZHOU', w * .51, h * .18);
  ctx.font = `bold ${h * .126}px monospace`;
  ctx.fillText(docket, w * .084, h * .59);
  ctx.font = `${h * .067}px sans-serif`;
  ctx.fillText('PACK STATION B   ·   SORT BAY 04', w * .084, h * .79);
  ctx.font = `${h * .078}px monospace`;
  ctx.fillText(waybill, w * .515, h * .81);
  const [a, b, c, d] = barcodeBounds;
  const bx = a * w, by = (1 - d) * h;
  const span = (c - a) * w;
  ctx.fillStyle = '#101820';
  let left = 0;
  for (const [i, width] of bars.entries()) {
    if (i % 2) ctx.fillRect(Math.round(bx + left * span / modules), by, Math.round(bx + (left + width) * span / modules) - Math.round(bx + left * span / modules), (d - b) * h);
    left += width;
  }
  ctx.strokeStyle = '#64707a'; ctx.lineWidth = 4; ctx.setLineDash([22, 15]);
  ctx.beginPath(); ctx.moveTo(w * .465, 0); ctx.lineTo(w * .465, h); ctx.stroke();
}
