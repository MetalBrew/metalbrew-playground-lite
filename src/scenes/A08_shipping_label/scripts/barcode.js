import { sans, mono } from '@lite/ui/typography.js';
import { code128 } from '@lite/shared/barcode/code128.js';

export const docket = 'ARC-1121-07';
export const waybill = 'MBX-HGH-042731';
export const barcodeBounds = [0.509, 0.268, 0.969, 0.718];
export { fanCount } from '@lite/shared/barcode/code128.js';
export const { bars, modules, decodeScan } = code128(waybill, barcodeBounds);

export function printLabel(ctx) {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = '#faf9f4';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ffb85c';
  ctx.fillRect(0, 0, w * 0.057, h);
  ctx.fillStyle = '#172632';
  ctx.font = `bold ${h * 0.092}px ${sans}`;
  ctx.fillText('METALBREW  /  PARCEL LAB', w * 0.084, h * 0.18);
  ctx.font = `${h * 0.079}px ${sans}`;
  ctx.fillText('ARCHIVE COPY · 07', w * 0.084, h * 0.38);
  ctx.fillText('DEMO SHIPMENT   /   HANGZHOU', w * 0.51, h * 0.18);
  ctx.font = `bold ${h * 0.126}px ${mono}`;
  ctx.fillText(docket, w * 0.084, h * 0.59);
  ctx.font = `${h * 0.067}px ${sans}`;
  ctx.fillText('PACK STATION B   ·   SORT BAY 04', w * 0.084, h * 0.79);
  ctx.font = `${h * 0.078}px ${mono}`;
  ctx.fillText(waybill, w * 0.515, h * 0.81);
  const [a, b, c, d] = barcodeBounds;
  const bx = a * w,
    by = (1 - d) * h;
  const span = (c - a) * w;
  ctx.fillStyle = '#101820';
  let left = 0;
  for (const [i, width] of bars.entries()) {
    if (i % 2)
      ctx.fillRect(
        Math.round(bx + (left * span) / modules),
        by,
        Math.round(bx + ((left + width) * span) / modules) - Math.round(bx + (left * span) / modules),
        (d - b) * h,
      );
    left += width;
  }
  ctx.strokeStyle = '#64707a';
  ctx.lineWidth = 4;
  ctx.setLineDash([22, 15]);
  ctx.beginPath();
  ctx.moveTo(w * 0.465, 0);
  ctx.lineTo(w * 0.465, h);
  ctx.stroke();
}
