import { code128 } from '@lite/shared/barcode/code128.js';

export const docket = 'ARC-1121-07';
export const waybill = 'MBX-HGH-042731';
export const barcodeBounds = [.509, .268, .969, .718];
export { fanCount } from '@lite/shared/barcode/code128.js';
export const { bars, modules, decodeScan } = code128(waybill, barcodeBounds);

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
