import { rearrange, leave, zoom } from './camera-motion.js';
import { cameraGroupTitle } from '../ui/camera-info.js';
import { msg } from '../locales/index.js';
import Camera from '@icon-park/svg/es/icons/Camera';
import { renderGlyph } from '../ui/lite-icons.js';
import { element } from '../ui/controls.js';
import { switchInput } from '../ui/toggle-field.js';
import { cameraTile, cameraHeader } from './camera-tile.js';
import './camera-windows.css';

const sides = [msg.common.left, msg.common.right].map((side) => msg.wrist.camera(side));
const aspect = 1.5,
  gap = 4;
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

export function createWristCameraPanels(root, left, right, redraw) {
  const area = element('aside', 'wrist-camera-area');
  area.setAttribute('aria-label', msg.wrist.feed);
  root.append(area);
  const views = new Map(),
    groups = new Map();
  let draft,
    preferences = new Map(),
    saved,
    sources = new Map(),
    primary = [],
    active = null,
    mode,
    host,
    onchange,
    ready = false,
    level = true,
    demoPanel,
    liveMounts,
    preview,
    drag,
    top = 0;

  function bounds() {
    return { x: 7, y: 7, w: innerWidth - 14, h: innerHeight - 14 };
  }
  function initialBounds() {
    const narrow = document.body.classList.contains('mobile-workspace');
    const header = host?.closest('.cr-instruments');
    const leftEdge = left.offsetLeft + left.offsetWidth;
    const start = narrow || demoPanel || leftEdge > innerWidth - 160 ? 0 : leftEdge;
    const edge = (demoPanel ?? right).offsetLeft;
    const end = edge > start + 160 ? edge : innerWidth;
    const y = (header?.getBoundingClientRect().bottom ?? 0) + 58;
    const bottom = narrow && right.offsetTop > y + 120 ? right.offsetTop : innerHeight;
    return { x: start + 12, y, w: end - start - 24, h: bottom - y - 14 };
  }
  function updateSelection({ grid, header }) {
    const selected = active?.parentElement === grid ? active : null;
    for (const panel of grid.children) panel.classList.toggle('selected', panel === selected);
    const info = selected ?? (grid.childElementCount === 1 ? grid.firstElementChild : null);
    header.select(info && views.get(info.cameraId));
  }
  function select(panel) {
    if (drag || active === panel) return;
    const previous = active && owner(active);
    const next = panel && owner(panel);
    active = panel;
    if (previous && previous !== next) updateSelection(previous);
    if (next) updateSelection(next);
    onchange?.();
  }
  function layout(group) {
    const { grid, node } = group;
    const panels = [...grid.children];
    const n = panels.length;
    if (!n) {
      groups.delete(node);
      node.remove();
      if (drag?.group === group) finish();
      return;
    }
    group.cols = n <= 3 ? n : Math.ceil(Math.sqrt(n));
    group.rows = Math.ceil(n / group.cols);
    node.classList.toggle('grouped', n > 1);
    const items = panels.map((p) => sources.get(p.cameraId));
    const title = n > 1 ? cameraGroupTitle(items) : null;
    group.header.name.replaceChildren(...(title ? [title] : []));
    updateSelection(group);
    const shared = n > 1 && items.every((s) => s.device === items[0].device);
    for (const panel of panels) {
      const { caption } = views.get(panel.cameraId);
      const { device, label, side } = sources.get(panel.cameraId);
      const text =
        shared && side === 2 && items.every((s) => s.side === 2) ? label.replace(/^头部/, '') : label;
      caption.replaceChildren(element('bdi', '', text));
      if (device && !shared) caption.prepend(element('bdi', '', device));
    }
    place(group);
  }
  function place(group, box = bounds()) {
    const { node, cols, rows } = group;
    const gaps = gap * (rows - 1);
    const max = Math.min((box.w - gap * (cols - 1)) / cols, ((box.h - gaps) * aspect) / rows);
    const size = Math.max(1, Math.min(group.size, max));
    group.width = size * cols + gap * (cols - 1);
    group.height = (size / aspect) * rows + gaps;
    group.x = clamp(group.x, box.x, box.x + box.w - group.width);
    group.y = clamp(group.y, box.y, box.y + box.h - group.height);
    node.classList.toggle('header-inside', group.y < 52);
    node.style.translate = group.x + 'px ' + group.y + 'px';
    node.style.width = group.width + 'px';
    node.style.gridTemplateColumns = 'repeat(' + cols + ',minmax(0,1fr))';
    group.actual = size;
  }
  function create(panel, from) {
    const box = initialBounds();
    const node = element('div', 'camera-group');
    const grid = element('div', 'camera-grid');
    const header = cameraHeader(() => dissolve(group));
    node.append(grid, header.bar);
    for (const corner of ['sw', 'se']) {
      const handle = element('i', 'camera-resizer');
      handle.dataset.corner = corner;
      node.append(handle);
    }
    const size = from?.actual ?? clamp(((box.h - 120) * aspect) / 3, 156, 296);
    const group = { node, grid, header, size, x: box.x, y: box.y };
    if (from) {
      group.x = from.x + 32;
      group.y = from.y + 64;
    } else {
      const rows = Math.max(1, Math.floor((box.h + 58) / (size / aspect + 58)));
      const occupied = [...groups.values()];
      for (let index = 0; index <= occupied.length; index++) {
        group.y = box.y + (index % rows) * (size / aspect + 58);
        group.x = box.x + Math.floor(index / rows) * (size + 18);
        if (
          !occupied.some(
            ({ x, y, width, height }) =>
              group.x < x + width &&
              group.x + size > x &&
              group.y < y + height &&
              group.y + size / aspect > y,
          )
        )
          break;
      }
    }
    groups.set(node, group);
    grid.append(panel);
    area.append(node);
    node.style.zIndex = ++top;
    layout(group);
    if (!from) node.classList.add('entering');
    node.onanimationend = () => node.classList.remove('entering');
    return group;
  }
  const owner = (panel) => groups.get(panel.closest('.camera-group'));
  function dissolve(group) {
    const box = bounds();
    rearrange([group], () => {
      const panels = [...group.grid.children];
      const size = Math.max(
        1,
        Math.min(
          group.actual,
          (box.w - (group.cols - 1) * 18) / group.cols,
          ((box.h - (group.rows - 1) * 58) * aspect) / group.rows,
        ),
      );
      const x = Math.min(group.x, box.x + box.w - size * group.cols - (group.cols - 1) * 18);
      const y = Math.min(group.y, box.y + box.h - (size * group.rows) / aspect - (group.rows - 1) * 58);
      for (const [i, tile] of panels.entries()) {
        const next = i ? create(tile, group) : group;
        next.size = size;
        next.x = x + (i % group.cols) * (size + 18);
        next.y = y + Math.floor(i / group.cols) * (size / aspect + 58);
        if (i) place(next, box);
      }
      layout(group);
    });
  }
  function inside(group, { clientX, clientY }) {
    return (
      clientX >= group.x &&
      clientX <= group.x + group.width &&
      clientY >= group.y &&
      clientY <= group.y + group.height
    );
  }
  function insertTile(state, index) {
    const { group, tile } = state;
    const grid = group.grid;
    const target = grid.children[index];
    const before = index > state.index ? target.nextElementSibling : target;
    if (grid.moveBefore) grid.moveBefore(tile, before);
    else grid.insertBefore(tile, before);
    state.index = index;
  }
  function moveTile(event) {
    const { group, tile, origin, index, x, y } = drag;
    const { cols, actual, grid } = group;
    const strideX = actual + gap,
      strideY = actual / aspect + gap;

    if (inside(group, event)) {
      const col = Math.floor((event.clientX - group.x + gap / 2) / strideX);
      const row = Math.floor((event.clientY - group.y + gap / 2) / strideY);
      const next = Math.min(grid.childElementCount - 1, row * cols + col);
      if (index !== next) rearrange([group], () => insertTile(drag, next), tile);
    }
    const dx = event.clientX - x + ((origin % cols) - (drag.index % cols)) * strideX;
    const dy = event.clientY - y + (Math.floor(origin / cols) - Math.floor(drag.index / cols)) * strideY;
    tile.style.setProperty('--camera-offset', dx + 'px ' + dy + 'px');
  }
  function releaseTile(state, event) {
    const { group, tile, origin, index } = state;
    const released = event?.type === 'pointerup';
    const outside = released && !inside(group, event);
    rearrange([group], () => {
      tile.classList.remove('lifted');
      tile.style.removeProperty('--camera-offset');
      if (outside) {
        const next = create(tile, group);
        next.x = event.clientX - state.grabX;
        next.y = event.clientY - state.grabY;
        place(next);
        layout(group);
      } else if (!released && index !== origin) insertTile(state, origin);
    });
  }
  function highlight(target) {
    drag.target?.node.classList.remove('camera-drop');
    drag.target = target;
    target?.node.classList.add('camera-drop');
  }
  function finish(event) {
    if (!drag || (event && drag.id !== event.pointerId)) return;
    const { group, target, id } = drag;
    clearTimeout(drag.hold);
    if (drag.tile) releaseTile(drag, event);
    highlight(null);
    drag = null;
    group.node.classList.remove('moving', 'manipulating');
    delete group.node.dataset.resizing;
    if (area.hasPointerCapture(id)) area.releasePointerCapture(id);
    if (event?.type === 'pointerup' && target && groups.has(target.node)) {
      rearrange([target, group], () => {
        target.grid.append(...group.grid.children);
        target.node.style.zIndex = ++top;
        layout(group);
        layout(target);
      });
    }
  }
  area.onpointerdown = (event) => {
    const node = event.target.closest('.camera-group');
    if (!node || drag || event.button !== 0) return;
    node.style.zIndex = ++top;
    if (event.target.closest('button,.camera-options')) return;
    const tile = event.target.closest('.wrist-camera-window');
    const same = tile?.classList.contains('selected');
    if (tile) select(tile);
    if (event.pointerType === 'touch') {
      for (const open of area.querySelectorAll('.touch')) if (open !== node) open.classList.remove('touch');
      node.classList.toggle('touch', !same || !node.classList.contains('touch'));
    }
    event.preventDefault();
    const group = groups.get(node);
    group.zoom?.finish();
    const { width, height, actual: size } = group;
    const corner = event.target.dataset.corner;
    node.classList.add('manipulating');
    if (corner) node.dataset.resizing = corner;
    drag = {
      group,
      corner,
      width,
      height,
      size,
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: group.x,
      top: group.y,
    };
    if (tile && group.grid.childElementCount > 1) {
      drag.hold = setTimeout(() => {
        const rect = tile.getBoundingClientRect();
        drag.tile = tile;
        drag.origin = drag.index = [...group.grid.children].indexOf(tile);
        drag.grabX = drag.x - rect.left;
        drag.grabY = drag.y - rect.top;
        tile.classList.add('lifted');
      }, 420);
    }
    area.setPointerCapture(drag.id);
  };
  area.onpointermove = (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const { group, x, y, left, top } = drag;
    const dx = event.clientX - x,
      dy = event.clientY - y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    clearTimeout(drag.hold);
    drag.moved = true;
    if (drag.tile) return moveTile(event);
    if (drag.corner) {
      const { width, height, size, corner } = drag;
      const west = corner === 'sw';
      const box = bounds();
      const availableX = west ? left + width - box.x : box.x + box.w - left;
      const availableY = box.y + box.h - top;
      const w = group.cols,
        h = group.rows / aspect;
      const delta = ((west ? -dx : dx) * w + dy * h) / (w * w + h * h);
      const limit = Math.min((availableX - width) / w, (availableY - height) / h);
      const amount = clamp(delta, Math.min(124, size) - size, limit);
      group.size = size + amount;
      group.x = left - (west ? amount * w : 0);
      place(group, box);
      return;
    }
    group.node.classList.add('moving');
    group.x = left + dx;
    group.y = top + dy;
    place(group);
    let target;
    for (const other of groups.values()) {
      if (other === group) continue;
      const u = (event.clientX - other.x) / other.width,
        v = (event.clientY - other.y) / other.height;
      if (
        u > 0.16 &&
        u < 0.84 &&
        v > 0.16 &&
        v < 0.84 &&
        (!target || +other.node.style.zIndex > +target.node.style.zIndex)
      )
        target = other;
    }
    if (target !== drag.target) highlight(target);
  };
  area.onpointerup = area.onpointercancel = area.onlostpointercapture = finish;
  area.addEventListener(
    'wheel',
    (event) => {
      const group = groups.get(event.target.closest('.camera-group'));
      if (!group || event.target.closest('.camera-options')) return;
      if (drag) return event.preventDefault();
      event.preventDefault();
      event.stopPropagation();
      if (drag) return;
      const factor = Math.exp(-clamp(event.deltaY * (event.deltaMode ? 16 : 1), -160, 160) * 0.0016);
      const from = group.node.getBoundingClientRect();
      const old = group.actual;
      group.size = Math.max(124, old * factor);
      place(group);
      group.size = group.actual;
      group.x += (1 - group.actual / old) * (event.clientX - group.x);
      group.y += (1 - group.actual / old) * (event.clientY - group.y);
      place(group);
      zoom(group, from);
    },
    { passive: false },
  );
  function sync() {
    area.hidden = demoPanel ? document.body.classList.contains('mobile-device') : !ready || right.inert;
    const box = bounds();
    for (const group of groups.values()) place(group, box);
    if (demoPanel) {
      demoPanel.querySelectorAll('[data-wrist-camera-side]').forEach((button) => {
        const id = primary[button.dataset.wristCameraSide];
        button.disabled = !sources.has(id);
        button.classList.toggle('selected', views.has(id));
        button.setAttribute('aria-pressed', String(views.has(id)));
      });
      const toggle = demoPanel.querySelector('[name="wrist-camera-level"]');
      if (toggle) toggle.checked = level;
    }
    onchange?.();
  }
  function remove(id, animate = false) {
    const view = views.get(id);
    const group = owner(view.panel);
    if (drag?.group === group) finish();
    if (active === view.panel) active = null;
    if (draft === view) draft = null;
    views.delete(id);
    if (animate) leave(view.panel, area);
    function close() {
      view.dispose();
      layout(group);
    }
    if (animate) rearrange([group], close);
    else close();
  }
  function openTile(id) {
    const source = sources.get(id);
    if (!source) throw Error('Camera unavailable');
    const options = preferences.get(id) ?? {
      crop: true,
      level: source.mount.video || source.mount.stream || source.mount.matrix ? false : level,
      angle: 0,
    };
    preferences.set(id, options);
    const view = cameraTile(id, source, options, {
      redraw,
      remove: () => toggleSource(id, false),
      select,
    });
    views.set(id, view);
    return view.panel;
  }
  function toggleSource(id, enabled = !views.has(id)) {
    if (views.has(id) === enabled) return;
    if (enabled) {
      const panel = openTile(id);
      create(panel);
      select(panel);
    } else remove(id, true);
    sync();
    redraw();
  }
  function selectSource(id) {
    toggleSource(id, true);
    focusSource(id);
  }
  function focusSource(id) {
    const panel = views.get(id)?.panel;
    if (!panel) return;
    owner(panel).node.style.zIndex = ++top;
    select(panel);
  }
  function groupSources(ids) {
    if (!ids.length) return;
    if (ids.length === 1) return selectSource(ids[0]);
    const panels = ids.map((id) => {
      toggleSource(id, true);
      return views.get(id).panel;
    });
    select(panels[0]);
    const affected = [...new Set(panels.map(owner))];
    const first = affected[0];
    rearrange(affected, () => {
      const group = [...first.grid.children].every((p) => panels.includes(p))
        ? first
        : create(panels[0], first);
      group.grid.append(...panels);
      group.node.style.zIndex = ++top;
      for (const old of affected) if (old !== group) layout(old);
      layout(group);
    });
    onchange?.();
  }

  function snapshot() {
    return {
      preferences,
      selected: active?.cameraId,
      windows: [...groups.values()]
        .sort((a, b) => a.node.style.zIndex - b.node.style.zIndex)
        .map(({ grid, x, y, size }) => ({
          ids: [...grid.children].map((panel) => panel.cameraId),
          x,
          y,
          size,
        })),
    };
  }
  function setSources(next, available, ids, menu, changed) {
    finish();
    const switching = mode !== next;
    const swap = switching && host && host === menu;
    const restore = swap && saved;
    if (switching) {
      saved = swap ? snapshot() : null;
      preferences = restore?.preferences ?? new Map();
    }
    for (const [id, view] of views) {
      const source = available.get(id);
      if (switching || !source) remove(id);
      else {
        view.update(source);
        view.mount = source.mount;
      }
    }
    for (const id of preferences.keys()) if (!available.has(id)) preferences.delete(id);
    mode = next;
    sources = available;
    primary = ids;
    host = menu;
    onchange = changed;
    if (restore) {
      for (const { ids, x, y, size } of restore.windows) {
        const panels = ids.filter((id) => sources.has(id)).map(openTile);
        if (!panels.length) continue;
        const group = create(panels[0]);
        group.grid.append(...panels.slice(1));
        Object.assign(group, { x, y, size });
      }
      active = views.get(restore.selected)?.panel ?? null;
    }
    for (const group of groups.values()) layout(group);
    sync();
    redraw();
  }
  const observer = new ResizeObserver(sync);
  observer.observe(left);
  observer.observe(right);
  const inertObserver = new MutationObserver(sync);
  inertObserver.observe(right, { attributes: true, attributeFilter: ['inert'] });
  const scene = document.querySelector('#scene-view');
  function deselect(event) {
    if (event.target.closest('.camera-label,.placement-tools')) return;
    for (const node of area.querySelectorAll('.touch')) node.classList.remove('touch');
    select(null);
  }
  scene?.addEventListener('pointerdown', deselect);
  window.addEventListener('resize', sync);
  function useMounts(mounts) {
    const entries = new Map();
    mounts?.forEach((mount, side) => {
      if (mount) entries.set(side, { mount, label: sides[side] ?? msg.wrist.head });
    });
    setSources(demoPanel ? 'demo' : 'scene', entries, [0, 1, 2]);
  }
  const cameraIcon = renderGlyph(Camera, 26, { strokeWidth: 3.5 });
  return {
    demoControls: `<section class="wrist-camera-controls" aria-label="${msg.wrist.title}"><h3>${msg.wrist.title}</h3>
    <div class="wrist-camera-settings"><div class="grip-controls wrist-camera-buttons" role="group" aria-label="${msg.wrist.both}">
    ${sides.map((name, side) => `<button type="button" data-action="wrist-camera-${side}" data-wrist-camera-side="${side}" aria-pressed="false" aria-label="${name}"><strong>${side ? 'R' : 'L'}</strong><span class="icon" aria-hidden="true">${cameraIcon}</span></button>`).join('')}</div>
    <label class="wrist-camera-level"><span>${msg.wrist.horizon}</span>${switchInput('wrist-camera-level', true)}</label></div></section>`,
    sync,
    setSources,
    toggleSource,
    selectSource,
    focusSource,
    groupSources,
    selectedPreview() {
      if (!active || area.hidden) return;
      const id = active.cameraId;
      const view = views.get(id);
      if (!view) return;
      return { id, label: sources.get(id).label, shot: view.canvas ?? view.mount };
    },
    selectedSource: (id) => !!active && active === views.get(id)?.panel,
    showing: (id) => views.has(id),
    setReady(value) {
      ready = value;
      sync();
    },
    setScene(mounts) {
      liveMounts = mounts;
      if (!demoPanel) useMounts(mounts);
    },
    setDemoPanel(panel, mounts) {
      if (demoPanel) observer.unobserve(demoPanel);
      demoPanel = panel;
      if (panel) observer.observe(panel);
      useMounts(panel ? mounts : liveMounts);
    },
    get feeds() {
      return [0, 1, 2].map((side) => views.has(primary[side]));
    },
    toggle(side, enabled) {
      toggleSource(primary[side], enabled);
    },
    setLevel(value) {
      level = value;
      for (const view of views.values()) if (!view.manual) view.setLevel(value);
      sync();
      redraw();
    },
    get level() {
      return level;
    },
    previewPose(mount) {
      if (draft) draft.mount = sources.get(draft.panel.cameraId).mount;
      draft = mount && views.get(mount.id);
      if (draft) draft.mount = mount;
      redraw();
    },
    preview(canvas, mount) {
      if (preview) preview.canvas = null;
      preview = canvas ? { canvas, mount } : null;
      redraw();
    },
    get views() {
      const items = area.hidden ? [] : [...views.values()].filter((view) => view.mount.matrix || !view.manual);
      if (preview) items.push(preview);
      return items;
    },
    dispose() {
      observer.disconnect();
      inertObserver.disconnect();
      scene?.removeEventListener('pointerdown', deselect);
      window.removeEventListener('resize', sync);
      for (const id of views.keys()) remove(id);
      area.remove();
    },
  };
}
