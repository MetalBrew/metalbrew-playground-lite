import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import { waterFlow } from '../../liquid/flow-visual.js';
import { puddleVisual } from '../../liquid/puddle-visual.js';
import { liquidSurface } from '../../liquid/surface-visual.js';
import { displayPalette as palette } from '../display-palette.js';
import { cupLimit, drinks } from './drinks.js';

const fonts = '"Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
const width = 904, height = 256;
const machineSteps = {
  cup: ['放入陶瓷杯', '杯口对准出液口'],
  select: ['选择饮品', '按下方任一饮品键'],
  filled: ['请换空杯', '杯中已有饮品'],
  heating: ['预热中', '正在加热水路'],
  extracting: ['正在萃取', '请稍候'],
  diluting: ['正在注水', '请稍候'],
  draining: ['正在滴滤', '请稍候'],
  paused: ['制作已暂停', '请将杯子放稳'],
  ready: ['制作完成', '请取杯'],
  standby: ['待机', '本次制作已结束'],
  limit: ['本轮制作结束', `已完成 ${cupLimit} 杯饮品`],
};

function canvasPlane(parent, size, pixels, depth) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = pixels;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const mesh = new Mesh(new PlaneGeometry(...size), new MeshBasicMaterial({ map: texture, toneMapped: false }));
  mesh.position.z = depth;
  parent.add(mesh);
  return { texture, ctx: canvas.getContext('2d') };
}

function write(ctx, text, x, y, size, color, weight = 600, font = fonts) {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function screen(parent, size) {
  const { ctx, texture } = canvasPlane(parent, size, [width, height], .0024);
  let previous;
  return ({ stage, drink, dispensed, progress, misaligned }) => {
    const shown = Math.round(dispensed);
    const key = `${stage}:${drink}:${shown}:${Math.round(progress * 100)}:${misaligned}`;
    if (key === previous) return;
    previous = key;
    const recipe = drinks[drink];
    const [title, guidance] = machineSteps[stage];
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = palette.header;
    ctx.fillRect(0, 0, width, 66);
    write(ctx, 'MetalBrew 自助咖啡机', 30, 46, 35, palette.onHeader, 800);
    ctx.textAlign = 'right';
    if (recipe) write(ctx, recipe.label, width - 30, 46, 34, palette.onHeader, 800);
    ctx.textAlign = 'left';

    const titleColor = stage === 'paused' ? palette.warning : stage === 'ready' ? palette.success : palette.text;
    write(ctx, title, 29, 144, 58, titleColor, 800);
    write(ctx, stage === 'cup' && misaligned ? '将杯口居中并放稳' : guidance, 30, 199, 33, '#465852');
    if (recipe) {
      ctx.textAlign = 'right';
      write(ctx, `${shown} / ${recipe.volume} mL`, width - 30, 141, 36, palette.text, 750, 'system-ui, sans-serif');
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
  const { ctx, texture } = canvasPlane(parent, size.map((length) => length * .92), [292, 130], .00415);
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
    write(ctx, drink.label, 153, 63, 49, ink, 750);
    write(ctx, drink.mark, 153, 105, 23, ink, 700, 'system-ui, sans-serif');
    texture.needsUpdate = true;
  };
}

export function initialize(scene) {
  const root = scene.getObjectByName('mujoco');
  const body = (id) => scene.getObjectByName(`body_${id}`);
  const options = { color: 0x5f3621, opacity: .95, roughness: .16 };
  const puddles = Array.from({ length: 3 }, () => puddleVisual({ ...options, color: 0x4b2b1c }));
  root.add(...puddles.map(({ mesh }) => mesh));
  let display, keys;
  const visuals = new Map();
  return ({ status }) => {
    const state = status?.coffee;
    if (!state) return;
    if (!display) {
      display = screen(body(state.display.body), state.display.size);
      keys = state.buttons.map((key) => button(body(key.body), state.buttonSize, drinks[key.drink]));
    }
    display(state.machine);
    keys.forEach((draw, i) => draw(state.machine.drink === state.buttons[i].drink));
    puddles[0].update(state.puddle, state.desk);
    state.spills.forEach((spill, i) => puddles[i + 1].update(spill, spill));
    const cups = state.cups ?? [{ ...state, body: state.cup }];
    for (const { flow, surface } of visuals.values()) {
      flow.meshes[0].visible = false;
      flow.meshes[1].count = 0;
      surface.mesh.visible = false;
    }
    for (const cup of cups) {
      if (!cup.drink) continue;
      let visual = visuals.get(cup.body);
      if (!visual) {
        const flow = waterFlow(options);
        const surface = liquidSurface(state.cupProfile, { color: options.color, clearance: .00035 });
        root.add(...flow.meshes);
        body(cup.body).add(surface.mesh);
        visual = { flow, surface };
        visuals.set(cup.body, visual);
      }
      const { flow, surface } = visual;
      const color = drinks[cup.drink].color;
      flow.meshes[0].material.color.set(cup.jet.length && state.machine.stage === 'diluting' ? 0xb0bec0 : color);
      flow.update(cup, status.time);
      surface.material.color.set(color);
      surface.update(cup.liquidPlane, cup.volume);
    }
  };
}
