import { sans } from '../ui/typography.js';
import {
  CanvasTexture,
  Euler,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  SRGBColorSpace,
  Vector3,
} from 'three';

export function createPanels(action) {
  const group = new Group(),
    raycaster = new Raycaster(),
    hover = [null, null];
  const style = getComputedStyle(document.documentElement);
  const colors = {
    card: style.getPropertyValue('--card').trim(),
    accent: '#00b992',
    text: '#f5f5f5',
    muted: style.getPropertyValue('--muted').trim(),
  };
  const angle = new Euler(0, 0, 0, 'YXZ'),
    heading = new Quaternion(),
    up = new Vector3(0, 1, 0);
  let aligned = false;
  function panel(width, height, x, y, z) {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = Math.round((768 * height) / width);
    const context = canvas.getContext('2d');
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.generateMipmaps = false;
    const material = new MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      opacity: 0,
    });
    const mesh = new Mesh(new PlaneGeometry(width, height), material);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 100;
    group.add(mesh);
    return { canvas, context, texture, mesh, buttons: [], key: '', title: '', rows: [], footer: '' };
  }
  const left = panel(0.7, 0.94, -0.57, -0.02, -1.12),
    right = panel(0.7, 0.94, 0.57, -0.02, -1.12),
    hint = panel(0.68, 0.24, 0, -0.31, -0.9);
  left.mesh.rotation.y = 0.2;
  right.mesh.rotation.y = -0.2;
  const panels = [left, right, hint];
  function wrap(ctx, text, x, y, width, lineHeight) {
    let line = '';
    for (const letter of text) {
      if (letter === '\n' || ctx.measureText(line + letter).width > width) {
        ctx.fillText(line, x, y);
        line = '';
        y += lineHeight;
      }
      if (letter !== '\n') line += letter;
    }
    ctx.fillText(line, x, y);
    return y + lineHeight;
  }
  function draw(view) {
    const { context: ctx, canvas, title, rows, footer } = view;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#252a29ed';
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, 32);
    ctx.fill();
    ctx.strokeStyle = '#ffffff18';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = colors.accent;
    ctx.font = `650 19px ${sans}`;
    ctx.fillText('METALBREW · WEBXR', 38, 49);
    ctx.fillStyle = colors.text;
    ctx.font = `750 34px ${sans}`;
    ctx.fillText(title, 38, 103);
    let y = 136;
    view.buttons = [];
    for (const row of rows) {
      if (row.label) {
        ctx.fillStyle = colors.muted;
        ctx.font = `500 23px ${sans}`;
        ctx.fillText(row.label, 38, y + 20);
        y += 37;
      }
      if (row.text) {
        ctx.fillStyle = colors.text;
        ctx.font = `500 25px ${sans}`;
        y = wrap(ctx, row.text, 38, y + 24, 692, 37) + 14;
      }
      if (!row.buttons) continue;
      const gap = 12,
        width = (692 - gap * (row.buttons.length - 1)) / row.buttons.length;
      row.buttons.forEach((button, index) => {
        const x = 38 + index * (width + gap),
          hovered = hover.some((value) => value?.id === button.id);
        ctx.globalAlpha = button.disabled ? 0.38 : 1;
        ctx.fillStyle = button.primary
          ? colors.accent
          : button.selected
            ? '#ebf6f2'
            : hovered
              ? '#ffffff38'
              : colors.card;
        ctx.beginPath();
        ctx.roundRect(x, y, width, 64, 18);
        ctx.fill();
        ctx.fillStyle = button.selected || button.primary ? '#163c32' : colors.text;
        ctx.font = `650 25px ${sans}`;
        ctx.textAlign = 'center';
        ctx.fillText(button.text, x + width / 2, y + 41, width - 20);
        ctx.textAlign = 'start';
        ctx.globalAlpha = 1;
        view.buttons.push({ ...button, x, y, width, height: 64 });
      });
      y += 82;
    }
    if (footer) {
      ctx.fillStyle = colors.muted;
      ctx.font = `500 22px ${sans}`;
      wrap(ctx, footer, 38, Math.max(y + 20, canvas.height - 96), 692, 32);
    }
    view.texture.needsUpdate = true;
  }
  function set(view, title, rows = [], footer = '') {
    const key = JSON.stringify([title, rows, footer]);
    if (view.key === key) return;
    Object.assign(view, { title, rows, footer, key });
    draw(view);
  }
  return {
    group,
    set(leftContent, rightContent, hintContent) {
      set(left, ...leftContent);
      set(right, ...rightContent);
      set(hint, ...hintContent);
    },
    reset() {
      aligned = false;
      hover.fill(null);
    },
    update(eye, orientation, delta, operating) {
      group.position.copy(eye);
      angle.setFromQuaternion(orientation);
      heading.setFromAxisAngle(up, angle.y);
      if (!aligned) {
        group.quaternion.copy(heading);
        aligned = true;
      } else if (group.quaternion.angleTo(heading) > 0.65)
        group.quaternion.slerp(heading, 1 - Math.exp(-delta * 5));
      for (const view of panels) {
        const target = view === hint ? Number(operating) : Number(!operating);
        view.mesh.material.opacity += (target - view.mesh.material.opacity) * (1 - Math.exp(-delta * 12));
        view.mesh.visible = view.mesh.material.opacity > 0.005;
      }
      group.updateMatrixWorld(true);
    },
    point(side, matrix, enabled) {
      raycaster.ray.origin.setFromMatrixPosition(matrix);
      raycaster.ray.direction.set(0, 0, -1).transformDirection(matrix);
      const hit = enabled
        ? raycaster
            .intersectObjects([left.mesh, right.mesh], false)
            .find((hit) => hit.object.material.opacity > 0.5)
        : null;
      let button = null;
      if (hit) {
        const view = hit.object === left.mesh ? left : right;
        const x = hit.uv.x * view.canvas.width,
          y = (1 - hit.uv.y) * view.canvas.height;
        button =
          view.buttons.find(
            (button) =>
              !button.disabled &&
              x >= button.x &&
              x <= button.x + button.width &&
              y >= button.y &&
              y <= button.y + button.height,
          ) || null;
      }
      if (hover[side]?.id !== button?.id) {
        hover[side] = button;
        draw(left);
        draw(right);
      }
      return { id: button?.id, distance: hit?.distance ?? 1.5 };
    },
    click(id) {
      if (id) action(id);
    },
    dispose() {
      for (const view of panels) {
        view.mesh.geometry.dispose();
        view.mesh.material.dispose();
        view.texture.dispose();
      }
      group.removeFromParent();
    },
  };
}
