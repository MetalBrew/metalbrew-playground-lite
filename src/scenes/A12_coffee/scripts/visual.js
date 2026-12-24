import { msg } from './messages.js';
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import { waterFlow } from '@lite/shared/liquid/flow-visual.js';
import { puddleVisual } from '@lite/shared/liquid/puddle-visual.js';
import { liquidSurface } from '@lite/shared/liquid/surface-visual.js';
import { displayPalette as palette } from '@lite/shared/display-palette.js';
import { cupLimit, drinks } from './drinks.js';

const fonts = '"Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
const width = 904,
  height = 256;
const machineSteps = () => ({
  cup: [msg.coffee.placeCup, msg.coffee.align],
  select: [msg.coffee.select, msg.coffee.press],
  filled: [msg.coffee.emptyCup, msg.coffee.filled],
  heating: [msg.coffee.preheating, msg.coffee.heating],
  extracting: [msg.coffee.brewing, msg.coffee.wait],
  diluting: [msg.coffee.water, msg.coffee.wait],
  draining: [msg.coffee.drips, msg.coffee.wait],
  paused: [msg.coffee.pause, msg.coffee.steady],
  ready: [msg.coffee.ready, msg.coffee.take],
  standby: [msg.coffee.standby, msg.coffee.finished],
  limit: [msg.coffee.complete, msg.coffee.made(cupLimit)],
});

function canvasPlane(parent, size, pixels, depth) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = pixels;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const mesh = new Mesh(
    new PlaneGeometry(...size),
    new MeshBasicMaterial({ map: texture, toneMapped: false }),
  );
  mesh.position.z = depth;
  parent.add(mesh);
  return { texture, ctx: canvas.getContext('2d') };
}

function write(ctx, text, x, y, size, color, weight = 600, font = fonts, maxWidth = ctx.canvas.width) {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y, maxWidth);
}

function screen(parent, size) {
  const { ctx, texture } = canvasPlane(parent, size, [width, height], 0.0024);
  let previous;
  return ({ stage, drink, dispensed, progress, misaligned }) => {
    const shown = Math.round(dispensed);
    const key = `${msg.coffee.shop}:${stage}:${drink}:${shown}:${Math.round(progress * 100)}:${misaligned}`;
    if (key === previous) return;
    previous = key;
    const recipe = drinks[drink];
    const [title, guidance] = machineSteps()[stage];
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = palette.header;
    ctx.fillRect(0, 0, width, 66);
    write(ctx, msg.coffee.shop, 30, 46, 35, palette.onHeader, 800);
    ctx.textAlign = 'right';
    if (recipe) write(ctx, recipe.label, width - 30, 46, 34, palette.onHeader, 800);
    ctx.textAlign = 'left';

    const titleColor =
      stage === 'paused' ? palette.warning : stage === 'ready' ? palette.success : palette.text;
    write(ctx, title, 29, 144, 58, titleColor, 800, fonts, recipe ? 550 : width - 60);
    write(
      ctx,
      stage === 'cup' && misaligned ? msg.coffee.centerCup : guidance,
      30,
      199,
      33,
      '#465852',
      600,
      fonts,
      width - 60,
    );
    if (recipe) {
      ctx.textAlign = 'right';
      write(
        ctx,
        `${shown} / ${recipe.volume} mL`,
        width - 30,
        141,
        36,
        palette.text,
        750,
        'system-ui, sans-serif',
      );
      ctx.textAlign = 'left';
      ctx.fillStyle = palette.inset;
      ctx.fillRect(30, 221, width - 60, 9);
      ctx.fillStyle = palette.header;
      ctx.fillRect(30, 221, (width - 60) * progress, 9);
    } else {
      ctx.fillStyle = palette.line;
      ctx.fillRect(30, 224, width - 60, 2);
    }
    texture.needsUpdate = true;
  };
}

function button(parent, size, drink) {
  const { ctx, texture } = canvasPlane(
    parent,
    size.map((length) => length * 0.92),
    [292, 130],
    0.00415,
  );
  let previous;
  return (selected) => {
    if (selected === previous) return;
    previous = selected;
    ctx.fillStyle = selected ? palette.header : palette.paper;
    ctx.fillRect(0, 0, 292, 130);
    ctx.fillStyle = selected ? palette.onHeader : palette.header;
    ctx.fillRect(17, 18, 12, 94);
    ctx.textAlign = 'center';
    const ink = selected ? palette.onHeader : palette.text;
    write(ctx, drink.label, 153, 63, 49, ink, 750, fonts, 228);
    write(ctx, drink.mark, 153, 105, 23, ink, 700, 'system-ui, sans-serif');
    texture.needsUpdate = true;
  };
}

export function initialize(root) {
  const options = { color: 0x5f3621, opacity: 0.95, roughness: 0.16 };
  const puddles = Array.from({ length: 3 }, () => puddleVisual({ ...options, color: 0x4b2b1c }));
  root.add(...puddles.map(({ mesh }) => mesh));
  let display, keys;
  const visuals = new Map();
  return ({ status }, nodes) => {
    const state = status?.coffee;
    if (!state) return;
    if (!display) {
      display = screen(nodes.body(state.display.body), state.display.size);
      keys = state.buttons.map((key) => button(nodes.body(key.body), state.buttonSize, drinks[key.drink]));
    }
    display(state.machine);
    keys.forEach((draw, i) => draw(state.machine.drink === state.buttons[i].drink));
    puddles[0].update(state.puddle, state.desk);
    state.spills.forEach((spill, i) => puddles[i + 1].update(spill, spill));
    const cups = state.cups;
    for (const { flow, surface } of visuals.values()) {
      flow.meshes[0].visible = false;
      flow.meshes[1].count = 0;
      surface.mesh.visible = false;
    }
    for (const cup of cups) {
      if (!cup.drink) continue;
      let visual = visuals.get(nodes.body(cup.body));
      if (!visual) {
        const flow = waterFlow(options);
        const surface = liquidSurface(state.cupProfile, { color: options.color, clearance: 0.00035 });
        root.add(...flow.meshes);
        nodes.body(cup.body).add(surface.mesh);
        visual = { flow, surface };
        visuals.set(nodes.body(cup.body), visual);
      }
      const { flow, surface } = visual;
      const color = drinks[cup.drink].color;
      flow.meshes[0].material.color.set(
        cup.jet.length && state.machine.stage === 'diluting' ? 0xb0bec0 : color,
      );
      flow.update(cup, status.time);
      surface.material.color.set(color);
      surface.update(cup.liquidPlane, cup.volume);
    }
  };
}
