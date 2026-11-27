import {
  CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace,
} from 'three';
import { scannerLaser } from '../../barcode/laser.js';
import { productImage, productKeys, productName } from './products.js';

const W = 676, H = 912;
const font = '"Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';

function drawOrder(ctx, order, images) {
  ctx.fillStyle = '#f9faf8';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#00c894';
  ctx.fillRect(0, 0, W, 151);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 51px ${font}`;
  ctx.fillText('MetalBrew 无人超市', W / 2, 77);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#101815';
  ctx.font = `800 49px ${font}`;
  ctx.fillText('订单', 43, 220);
  ctx.font = `600 38px ${font}`;
  ctx.fillText(`No.${order.number}`, 153, 223);
  ctx.fillStyle = '#cdd5d1';
  ctx.fillRect(43, 260, W - 86, 3);
  order.lines.forEach(({ sku, quantity }, index) => {
    const top = 279 + index * 131;
    const image = images.get(sku);
    ctx.fillStyle = '#e7eeea';
    ctx.beginPath();
    ctx.roundRect(46, top + 4, 88, 88, 15);
    ctx.fill();
    if (image?.complete && image.naturalWidth) {
      const scale = 69 / Math.max(image.naturalWidth, image.naturalHeight);
      const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
      ctx.drawImage(image, 90 - width / 2, top + 48 - height / 2, width, height);
    }
    ctx.fillStyle = '#101815';
    ctx.font = `700 45px ${font}`;
    ctx.fillText(productName(sku), 157, top + 49);
    ctx.font = `800 48px ${font}`;
    ctx.textAlign = 'right';
    ctx.fillText(`×${quantity}`, W - 55, top + 49);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#cdd5d1';
    ctx.fillRect(43, top + 113, W - 86, 3);
  });
  if (order.result === 'pending') return;
  ctx.font = `700 31px ${font}`;
  ctx.fillStyle = order.result === 'complete' ? '#168a65' : '#b03632';
  ctx.fillText(order.result === 'complete' ? '配货完成' : '配货失败', 47, H - 63);
}

export async function initialize(scene) {
  const updateLaser = scannerLaser(scene.getObjectByName('mujoco'));
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new MeshBasicMaterial({ map: texture, toneMapped: false });
  let order, mesh;
  const images = new Map(await Promise.all(productKeys.map(async (sku) => {
    const image = new Image();
    image.src = productImage(sku);
    await image.decode();
    return [sku, image];
  })));

  function redraw() {
    if (!order) return;
    drawOrder(ctx, order, images);
    texture.needsUpdate = true;
  }

  return ({ status }) => {
    const next = status?.supermarket;
    if (!next) return;
    updateLaser(next.laser);
    if (!mesh) {
      const { body, size, surface } = next.display;
      mesh = new Mesh(new PlaneGeometry(...size), material);
      mesh.position.z = surface;
      scene.getObjectByName(`body_${body}`).add(mesh);
    }
    if (order?.number === next.number && order.result === next.result) return;
    order = next;
    redraw();
  };
}
