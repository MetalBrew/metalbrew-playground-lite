import { asset } from '@lite/assets';
import { msg } from './messages.js';
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import { displayPalette as palette } from '@lite/shared/display-palette.js';

const ink = '#42544e';
const font = '"Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
const spoolColors = { amber: '#dc9a53', cobalt: '#4276b1', eucalyptus: '#658d7a', coral: '#cb6556' };
const markSizes = {
  printer_brand: [0.102, 0.01953],
  side_brand: [0.144, 0.02757],
  ams_brand: [0.044, 0.00842],
  rack_brand: [0.054, 0.01034],
  plate_printed_mark: [0.056, 0.01072],
  plate_blank_mark: [0.056, 0.01072],
  plate_printed_reverse: [0.056, 0.01072],
  plate_blank_reverse: [0.056, 0.01072],
};

function canvasTexture(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return { canvas, texture, ctx: canvas.getContext('2d') };
}

function plane(parent, size, texture, transparent = false, depth = 0) {
  const mesh = new Mesh(
    new PlaneGeometry(...size),
    new MeshBasicMaterial({
      map: texture,
      transparent,
      alphaTest: transparent ? 0.08 : 0,
      toneMapped: false,
    }),
  );
  mesh.position.z = depth;
  parent.add(mesh);
  return mesh;
}

function text(ctx, value, x, y, size, color, weight = 600, maxWidth = ctx.canvas.width) {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.fillText(value, x, y, maxWidth);
}

function roundRect(ctx, x, y, w, h, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
}

function tintedMark(image, color) {
  const { canvas, texture, ctx } = canvasTexture(672, 129);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return texture;
}

function display(parent, size, brand) {
  const { ctx, texture } = canvasTexture(720, 422);
  const mesh = plane(parent, size, texture, false, 0.0115);
  mesh.castShadow = false;
  let previous;
  return ({ plate, doorOpen, lidOpen, slots }) => {
    const key = [plate, doorOpen, lidOpen, ...slots.map((item) => item?.color)].join(':');
    if (key === previous) return;
    previous = key;
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, 720, 422);
    ctx.fillStyle = palette.header;
    ctx.fillRect(0, 0, 720, 71);
    ctx.drawImage(brand, 25, 19, 173, 33);
    text(ctx, '3D PRINTER', 527, 47, 26, palette.onHeader, 760);

    const title =
      plate === 'printed' ? msg.printer.printed : plate ? msg.printer.standby : msg.printer.waiting;
    text(ctx, title, 27, 135, 51, palette.text, 760, 405);
    text(
      ctx,
      plate === 'printed' ? msg.printer.finished : plate ? msg.printer.installed : msg.printer.missing,
      28,
      178,
      29,
      ink,
      600,
      405,
    );
    roundRect(ctx, 454, 100, 240, 89, 14, palette.inset);
    text(
      ctx,
      msg.printer.doorState(doorOpen ? msg.printer.open : msg.printer.closed),
      470,
      135,
      26,
      palette.text,
      600,
      208,
    );
    text(
      ctx,
      msg.printer.lidState(lidOpen ? msg.printer.open : msg.printer.closed),
      470,
      170,
      26,
      palette.text,
      600,
      208,
    );
    ctx.fillStyle = palette.line;
    ctx.fillRect(26, 204, 668, 2);
    text(ctx, msg.printer.slots, 28, 245, 27, ink, 750);
    slots.forEach((slot, index) => {
      const x = 26 + index * 170;
      roundRect(ctx, x, 261, 157, 126, 14, palette.inset);
      text(ctx, `0${index + 1}`, x + 13, 295, 24, ink, 740);
      const color = spoolColors[slot?.color] ?? palette.line;
      roundRect(ctx, x + 13, 313, 129, 12, 6, palette.line);
      if (slot?.fill) roundRect(ctx, x + 13, 313, 129 * slot.fill, 12, 6, color);
      text(
        ctx,
        slot ? (slot.fill ? `${slot.fill * 100}%` : msg.printer.empty) : msg.printer.free,
        x + 13,
        364,
        26,
        slot?.fill === 0 ? palette.warning : palette.text,
        600,
        130,
      );
    });
    texture.needsUpdate = true;
  };
}

export async function initialize(scene) {
  const brand = new Image();
  brand.src = asset('metalbrew.svg');
  await brand.decode();
  const light = tintedMark(brand, palette.onHeader);
  const dark = tintedMark(brand, '#293336');
  const glass = [];
  scene.traverse((object) => {
    if (object.isMesh && ['glass', 'canopy'].includes(object.material.name.split('/').at(-1)))
      glass.push(object);
  });

  let draw;
  return ({ status }, nodes) => {
    const state = status?.printing;
    if (!state) return;
    if (!draw) {
      for (const mesh of glass) mesh.castShadow = false;
      for (const [name, id] of Object.entries(state.marks)) {
        const texture = ['printer_brand', 'side_brand'].includes(name) ? dark : light;
        plane(nodes.body(id), markSizes[name], texture, true);
      }
      draw = display(nodes.body(state.display.body), state.display.size, light.image);
    }
    draw(state);
  };
}
