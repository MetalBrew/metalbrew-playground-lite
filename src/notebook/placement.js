import { Quaternion, Vector3 } from 'three';
import Move from '@icon-park/svg/es/icons/Move';
import Rotate from '@icon-park/svg/es/icons/Rotate';
import Check from '@icon-park/svg/es/icons/Check';
import Close from '@icon-park/svg/es/icons/Close';
import { locale } from '../locales/index.js';
import { PositionHandle } from '../ui/custom-icons.js';
import { button, element } from '../ui/controls.js';
import { setPressed } from '../ui/choice-state.js';
import { motion } from '../ui/lite-motion.js';
import { cameraOrientation } from '../workspace/observation.js';

const t = (zh, en) => (locale === 'zh' ? zh : en);
const rounded = (vector) => vector.toArray().map((n) => +n.toFixed(7));

const positionLabel = t('编辑位置', 'Edit position');

export function positionButton(open) {
  const edit = button(positionLabel, PositionHandle, open, positionLabel);
  edit.classList.add('nb-position');
  return edit;
}

export function labelEditor(root, open) {
  root.classList.add('scene-label');
  const edit = button(positionLabel, PositionHandle, open);
  edit.classList.add('label-editor');
  root.append(edit);
}

export function cameraPlacement(node, preview, edit) {
  const position = new Vector3(...node.position);
  const distance = position.distanceTo(new Vector3(...node.target));
  const quaternion = new Quaternion().setFromRotationMatrix(cameraOrientation(node.position, node.target));
  let draft = node;
  preview(node);
  return {
    camera: true,
    position,
    quaternion,
    change() {
      const target = new Vector3(0, 0, -distance).applyQuaternion(quaternion).add(position);
      draft = { ...node, position: rounded(position), target: rounded(target) };
      preview(draft);
    },
    commit: () => edit({ action: 'edit', id: node.id, position: draft.position, target: draft.target }),
    dispose: () => preview(null),
  };
}

export function editPlacement(stage, pose, done, toast) {
  const { position } = pose;
  const bar = element('div', 'placement-tools');
  const move = button(t('移动', 'Move'), Move, () => mode('translate'));
  const rotate = button(t('旋转', 'Rotate'), Rotate, () => mode('rotate'));
  const cancel = button(t('取消', 'Cancel'), Close, finish);
  const apply = button(t('确认', 'Apply'), Check, submit);
  bar.append(move, rotate, element('i', ''), cancel, apply);
  const root = document.querySelector('#scene-sprites');
  root.append(bar);
  let closed = false;
  const point = new Vector3();
  function anchor() {
    const w = root.clientWidth,
      h = root.clientHeight;
    stage.camera.updateMatrixWorld();
    point.set(position.x, position.z, -position.y).project(stage.camera);
    const edge = bar.offsetWidth / 2 + 10;
    const { left = 0, right = 0, bottom = 0, top = 0 } = stage.viewInsets;
    const x = Math.max(left + edge, Math.min(w - right - edge, ((point.x + 1) * w) / 2));
    const y = ((1 - point.y) * h) / 2;
    bar.style.left = x + 'px';
    const lower = h - bottom;
    bar.style.top =
      Math.min(lower - 32, Math.max(Math.max(78, top) + 32, y > lower - 148 ? y - 108 : y + 108)) + 'px';
  }
  const handle = stage.editPlacement({
    ...pose,
    change() {
      pose.change();
      anchor();
      stage.invalidate();
    },
  });
  function mode(value) {
    setPressed(move, value === 'translate');
    setPressed(rotate, value === 'rotate');
    handle.mode(value);
  }
  mode('translate');
  const target = new Vector3(position.x, position.z, -position.y);
  const eye = stage.camera.position.clone().sub(stage.controls.target).add(target);
  stage.transitionCamera({ position: eye.toArray(), target: target.toArray() });
  anchor();
  stage.controls.addEventListener('change', anchor);
  stage.camera.addEventListener('projectionchange', anchor);
  window.addEventListener('keydown', key, true);
  function key(event) {
    if (
      (event.key !== 'Escape' && event.key !== 'Enter') ||
      bar.inert ||
      event.target.closest?.('input,textarea,[contenteditable],:popover-open,dialog')
    )
      return;
    if (event.key === 'Enter' && event.target.closest?.('button')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') finish();
    else void submit();
  }
  async function submit() {
    if (bar.inert) return;
    bar.inert = true;
    try {
      await pose.commit();
      finish();
    } catch (error) {
      toast(error.message);
      bar.inert = false;
    }
  }
  function finish() {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', key, true);
    stage.controls.removeEventListener('change', anchor);
    stage.camera.removeEventListener('projectionchange', anchor);
    handle.dispose();
    pose.dispose();
    bar.inert = true;
    if (motion.reduced()) bar.remove();
    else bar.animate({ opacity: [1, 0], scale: [1, 0.9] }, motion.loadingExit).onfinish = () => bar.remove();
    stage.invalidate();
    done();
  }
  return finish;
}

export function robotPlacement(pose, id, edit) {
  return {
    ...pose,
    commit() {
      const [x, y, z, w] = rounded(pose.quaternion);
      return edit({ action: 'place', id, pos: rounded(pose.position), quat: [w, x, y, z] });
    },
  };
}
