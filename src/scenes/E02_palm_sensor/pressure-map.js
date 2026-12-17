export const pressureScale = {
  maxKPa: 50, sigmaMm: 4, gridMm: 1,
  stops: [
    { kPa: 0, color: '#dfe7e7' }, { kPa: 2, color: '#5aadc3' },
    { kPa: 8, color: '#269f9a' }, { kPa: 18, color: '#dccb58' },
    { kPa: 32, color: '#ed8950' }, { kPa: 50, color: '#b93b48' },
  ],
};

const pitch = pressureScale.gridMm / 1000;
const cellArea = pitch ** 2;
const sigma = pressureScale.sigmaMm / pressureScale.gridMm;
const radius = 3 * sigma;
const outlineColor = [136, 156, 155];
const stops = pressureScale.stops.map(({ color }) => [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16)));
const colors = Array.from({ length: 256 }, (_, i) => {
  const position = i * (stops.length - 1) / 255, start = Math.min(Math.floor(position), stops.length - 2);
  return stops[start].map((channel, j) => Math.round(channel + (stops[start + 1][j] - channel) * (position - start)));
});

function rasterize(polygon, mask, grid) {
  if (polygon.length < 3) return;
  const { uMin, vMax, width, height } = grid;
  let bottom = Infinity, top = -Infinity;
  for (const [, v] of polygon) { bottom = Math.min(bottom, v); top = Math.max(top, v); }
  const first = Math.max(0, Math.ceil((vMax - top) / pitch - 0.5));
  const last = Math.min(height - 1, Math.floor((vMax - bottom) / pitch - 0.5));
  for (let row = first; row <= last; row++) {
    const v = vMax - (row + 0.5) * pitch;
    let left = Infinity, right = -Infinity, prev = polygon.at(-1);
    for (const point of polygon) {
      if ((prev[1] > v) !== (point[1] > v)) {
        const u = prev[0] + (point[0] - prev[0]) * (v - prev[1]) / (point[1] - prev[1]);
        left = Math.min(left, u); right = Math.max(right, u);
      }
      prev = point;
    }
    const x0 = Math.max(0, Math.ceil((left - uMin) / pitch - 0.5));
    const x1 = Math.min(width - 1, Math.floor((right - uMin) / pitch - 0.5));
    if (x1 >= x0) mask.fill(1, row * width + x0, row * width + x1 + 1);
  }
}

function distribute(contact, mask, grid, indices, weights) {
  const { uMin, vMax, width, height, pressure } = grid;
  const x = (contact.uv[0] - uMin) / pitch - 0.5, y = (vMax - contact.uv[1]) / pitch - 0.5;
  const x0 = Math.max(0, Math.ceil(x - radius)), x1 = Math.min(width - 1, Math.floor(x + radius));
  const y0 = Math.max(0, Math.ceil(y - radius)), y1 = Math.min(height - 1, Math.floor(y + radius));
  let count = 0, sum = 0;
  for (let row = y0; row <= y1; row++) {
    for (let col = x0; col <= x1; col++) {
      const index = row * width + col, squared = (x - col) ** 2 + (y - row) ** 2;
      if (!mask[index] || squared > radius ** 2) continue;
      const weight = Math.exp(-squared / (2 * sigma ** 2));
      indices[count] = index; weights[count++] = weight; sum += weight;
    }
  }
  if (!sum) return;
  const kPa = contact.normalForce / (sum * cellArea * 1000);
  for (let i = 0; i < count; i++) pressure[indices[i]] += weights[i] * kPa;
}

export function createPressureMap(canvas) {
  const ctx = canvas.getContext('2d');
  const raster = document.createElement('canvas'), pixels = raster.getContext('2d');
  const kernelCells = (2 * Math.ceil(radius) + 1) ** 2;
  const indices = new Uint32Array(kernelCells), weights = new Float64Array(kernelCells);
  const grids = new Map();

  function prepare(hand, side) {
    const existing = grids.get(side);
    if (existing) return existing;
    const [u0, v0, u1, v1] = hand.bounds;
    const uMin = (Math.floor(u0 / pitch) - 1) * pitch, vMax = (Math.ceil(v1 / pitch) + 1) * pitch;
    const width = Math.ceil((u1 - uMin) / pitch) + 1, height = Math.ceil((vMax - v0) / pitch) + 1;
    const size = width * height;
    const grid = { uMin, vMax, width, height, mask: new Uint8Array(size), surface: new Uint8Array(size), pressure: new Float64Array(size), image: pixels.createImageData(width, height) };
    grids.set(side, grid);
    return grid;
  }

  function update(hand, side) {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
    const grid = prepare(hand, side), { outline } = hand;
    grid.mask.fill(0);
    grid.pressure.fill(0);
    for (const polygon of outline) rasterize(polygon, grid.mask, grid);
    let handForce = 0;
    const palmarContacts = new Map();
    for (const contact of hand.contacts) {
      handForce += contact.normalForce;
      if (contact.orientation !== 'palm') continue;
      const points = palmarContacts.get(contact.polygon);
      if (points) points.push(contact);
      else palmarContacts.set(contact.polygon, [contact]);
    }
    for (const [polygon, points] of palmarContacts) {
      grid.surface.fill(0);
      rasterize(outline[polygon], grid.surface, grid);
      for (const contact of points) distribute(contact, grid.surface, grid, indices, weights);
    }
    let totalKPa = 0, peakKPa = 0;
    const { image, mask, pressure } = grid, rgba = image.data;
    for (let i = 0; i < pressure.length; i++) {
      const j = 4 * i;
      if (!mask[i]) { rgba[j + 3] = 0; continue; }
      const value = pressure[i];
      totalKPa += value; peakKPa = Math.max(peakKPa, value);
      const level = Math.min(255, Math.round(255 * Math.sqrt(value / pressureScale.maxKPa)));
      const edge = !mask[i - 1] || !mask[i + 1] || !mask[i - grid.width] || !mask[i + grid.width];
      const color = edge && !level ? outlineColor : colors[level];
      rgba[j] = color[0]; rgba[j + 1] = color[1]; rgba[j + 2] = color[2]; rgba[j + 3] = 255;
    }
    if (width > 12 && height > 8) {
      if (raster.width !== grid.width) raster.width = grid.width;
      if (raster.height !== grid.height) raster.height = grid.height;
      pixels.putImageData(image, 0, 0);
      const scale = Math.min((width - 12) / grid.width, (height - 8) / grid.height);
      const left = (width - scale * grid.width) / 2, top = (height - scale * grid.height) / 2;
      ctx.save();
      ctx.translate(side === 'right' ? width - left : left, top);
      ctx.scale(side === 'right' ? -scale : scale, scale);
      ctx.drawImage(raster, 0, 0);
      ctx.restore();
      const x = 11, y = height - 10, length = 20 * scale / pressureScale.gridMm;
      ctx.strokeStyle = ctx.fillStyle = '#506762';
      ctx.beginPath(); ctx.moveTo(x, y - 3); ctx.lineTo(x, y); ctx.lineTo(x + length, y); ctx.lineTo(x + length, y - 3); ctx.stroke();
      ctx.font = '10px system-ui, sans-serif'; ctx.fillText('20 mm', x, y - 6);
    }
    const mappedForce = totalKPa * cellArea * 1000;
    return { handForce, mappedForce, peakKPa };
  }

  return { update };
}
