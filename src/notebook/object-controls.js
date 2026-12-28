import { Box3, Matrix4, Vector3, Quaternion } from 'three';
import { PositionHandle } from '../ui/custom-icons.js';
import Paperclip from '@icon-park/svg/es/icons/Paperclip';
import Info from '@icon-park/svg/es/icons/Info';
import { button, element } from '../ui/controls.js';
import { locale } from '../locales/index.js';
import { runtime } from '../create/host.js';
import { motion } from '../ui/lite-motion.js';
import { turns } from '../create/storage.js';
import { objectSource, editObject } from './object-editor.js';
import { objectOutline } from '../rendering/object-outline.js';
import './objects.css';

const t = (zh, en) => (locale === 'zh' ? zh : en);
const round = (v) => v.toArray().map((n) => +n.toFixed(7));

function placement(object, parts, origin, apply, move, release, sync) {
  const position = origin.position.clone();
  const quaternion = origin.quaternion.clone();
  const inverse = quaternion.clone().invert();
  const saved = parts.map((node) => ({
    node,
    position: node.position.clone(),
    quaternion: node.quaternion.clone(),
  }));
  function restore() {
    for (const part of saved) {
      const { node } = part;
      node.position.copy(part.position);
      node.quaternion.copy(part.quaternion);
      node.updateMatrix();
    }
  }
  return {
    position,
    quaternion,
    freeRotation: true,
    change() {
      const rotation = quaternion.clone().multiply(inverse);
      for (const part of saved) {
        const { node } = part;
        node.position.copy(part.position).sub(origin.position).applyQuaternion(rotation).add(position);
        node.quaternion.multiplyQuaternions(rotation, part.quaternion);
        node.updateMatrix();
      }
      sync();
    },
    async commit() {
      const [x, y, z, w] = round(quaternion.clone().normalize());
      if (object.free) return move([...round(position), w, x, y, z]);
      const source = objectSource(runtime().project, object);
      const node = source.body.cloneNode(true);
      for (const attr of ['euler', 'axisangle', 'xyaxes', 'zaxis']) node.removeAttribute(attr);
      node.setAttribute('pos', round(position).join(' '));
      node.setAttribute('quat', [w, x, y, z].join(' '));
      await apply(source.changes({ xml: new XMLSerializer().serializeToString(node) }));
    },
    dispose() {
      restore();
      sync();
      release();
    },
  };
}

export function objectControls(stage, project, meta, visual, options) {
  const root = document.querySelector('#scene-sprites');
  const outline = objectOutline(stage);
  const bar = element('div', 'placement-tools object-tools');
  const move = button(t('移动', 'Move'), PositionHandle, start);
  const attach = button(t('附加到聊天', 'Attach to chat'), Paperclip, () => link(true));
  const info = button(t('物理信息', 'Physics'), Info, details);
  info.setAttribute('aria-haspopup', 'dialog');
  bar.append(move, attach, info);
  bar.inert = true;
  root.append(bar);
  let candidate, selected, timeout, hide;
  const view = new Matrix4(),
    matrix = new Matrix4();
  const bounds = new Box3(),
    box = new Box3();
  function target(id) {
    return meta().sceneObjects?.[id];
  }
  function collect(object) {
    const parts = [],
      anchors = [];
    const scene = visual();
    const meshes = [];
    function collectPart(node, id) {
      if (!node?.visible || target(id) !== object) return;
      parts.push(node);
      node.traverse((mesh) => {
        // Batched geometry still has a source mesh. Exclude lighting and overlay helpers.
        if (!mesh.isMesh || mesh.isInstancedMesh || !mesh.layers.isEnabled(0)) return;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        meshes.push(mesh);
        if (id === object.body) anchors.push(mesh);
      });
    }
    scene.bodies.forEach((node, i) => collectPart(node, meta().visualBodies[i]));
    scene.added?.forEach(collectPart);
    return { object, parts, meshes, anchors: anchors.length ? anchors : meshes };
  }
  function hover(object) {
    if (object === candidate) return;
    clearTimeout(timeout);
    candidate = object;
    outline.show(selected, !!selected);
    if (object && selected?.object !== object)
      timeout = setTimeout(() => {
        outline.show(collect(object), false);
      }, 100);
  }
  function link(attach = false) {
    const live = runtime();
    if (live?.project !== project) return;
    const object = selected?.object;
    const name = object?.name || '#' + object?.body;
    live.objectLink(
      object
        ? {
            id: 'sim://' + encodeURIComponent(project.id) + '/body/' + encodeURIComponent(name),
            scene: project.id,
            body: object.body,
            name,
          }
        : null,
      attach,
    );
  }
  function close() {
    hide?.();
    hide = null;
  }
  let travel;
  function select(object) {
    hover(null);
    if (!selected && !object) return;
    close();
    const from = object && selected && !bar.inert && !motion.reduced() && bar.getBoundingClientRect();
    travel?.cancel();
    selected = object ? collect(object) : null;
    if (selected) {
      move.disabled = !(object.free || (object.fixed && object.name));
      move.title = move.disabled ? t('关节约束', 'Joint constrained') : t('移动', 'Move');
    }
    link();
    outline.show(selected, !!selected);
    update();
    if (from && !bar.inert) {
      const to = bar.getBoundingClientRect();
      const delta = 'translate(' + (from.x - to.x) + 'px,' + (from.y - to.y) + 'px)';
      travel = bar.animate({ transform: [delta, 'none'] }, motion.panel);
    }
  }
  function projectBox(selection, w, h) {
    bounds.makeEmpty();
    for (const mesh of selection.anchors) {
      mesh.updateWorldMatrix(true, false);
      matrix.multiplyMatrices(view, mesh.matrixWorld);
      bounds.union(box.copy(mesh.geometry.boundingBox).applyMatrix4(matrix));
    }
    const { min, max } = bounds;
    const visible = min.z > -1 && min.z < 1 && max.x > -1 && min.x < 1 && max.y > -1 && min.y < 1;
    if (!visible) return;
    const x = Math.round(((1 + min.x) * w) / 2) - 3;
    const y = Math.round(((1 - max.y) * h) / 2) - 3;
    const width = Math.ceil(((max.x - min.x) * w) / 2) + 6;
    return { x: x + width / 2, y };
  }
  function update() {
    if (!selected) {
      if (!bar.inert) bar.inert = true;
      return;
    }
    stage.camera.updateMatrixWorld();
    view.multiplyMatrices(stage.camera.projectionMatrix, stage.camera.matrixWorldInverse);
    const w = root.clientWidth,
      h = root.clientHeight;
    const restricted = !!turns()?.binding;
    if (attach.disabled !== restricted) {
      attach.disabled = restricted;
      attach.title = restricted
        ? t('仅全局 Agent 可附加物体', 'Global Agent only')
        : t('附加到聊天', 'Attach to chat');
    }
    const anchor = projectBox(selected, w, h);
    if (bar.inert !== !anchor) bar.inert = !anchor;
    if (!anchor) return;
    const { left = 0, right = 0, top = 0, bottom = 0 } = stage.viewInsets;
    const edge = bar.offsetWidth / 2 + 8;
    bar.style.left =
      Math.max(edge, Math.min(w - edge, Math.max(left + edge, Math.min(w - right - edge, anchor.x)))) + 'px';
    bar.style.top = Math.min(h - bottom - 28, Math.max(30 + top, anchor.y - 34)) + 'px';
  }
  function details() {
    if (hide) return close();
    try {
      const object = selected.object;
      hide = editObject(
        info,
        object,
        objectSource(project, object),
        meta().simulation.gravity,
        options.apply,
        close,
      );
    } catch (e) {
      options.toast(e.message);
    }
  }
  async function start() {
    const choice = selected;
    const { object, parts } = choice;
    move.disabled = true;
    let release;
    try {
      release = await options.hold();
      if (selected !== choice) return release();
      const pose = placement(
        object,
        parts,
        options.origin(object.body),
        options.apply,
        (pose) => options.move(object.body, pose),
        release,
        () => visual()?.syncTransforms(parts),
      );
      select(null);
      options.place(pose);
    } catch (e) {
      release?.();
      options.toast(e.message);
    } finally {
      if (selected === choice) move.disabled = false;
    }
  }
  function key(event) {
    if (
      event.key === 'Escape' &&
      selected &&
      !hide &&
      !event.target.closest?.('input,textarea,[contenteditable],:popover-open,dialog')
    )
      select(null);
  }
  stage.controls.addEventListener('change', update);
  stage.camera.addEventListener('projectionchange', update);
  window.addEventListener('keydown', key);
  return {
    target,
    hover,
    select,
    update,
    dispose() {
      select(null);
      stage.controls.removeEventListener('change', update);
      stage.camera.removeEventListener('projectionchange', update);
      window.removeEventListener('keydown', key);
      outline.dispose();
      bar.remove();
    },
  };
}

export function bodyPose(poses, body) {
  const i = body * 7;
  return {
    position: new Vector3().fromArray(poses, i),
    quaternion: new Quaternion(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 3]),
  };
}
