import Camera from '@icon-park/svg/es/icons/Camera';
import Close from '@icon-park/svg/es/icons/Close';
import Cube from '@icon-park/svg/es/icons/Cube';
import FileText from '@icon-park/svg/es/icons/FileText';
import Play from '@icon-park/svg/es/icons/PlayOne';
import { locale, msg } from '../locales/index.js';
import { button, element } from '../ui/controls.js';
import { horizontalWheel, updateKeyedList } from '../ui/list.js';
import { renderGlyph } from '../ui/lite-icons.js';

function chip(attachment) {
  const { id, file, object, folder, frame, preview, video, poster } = attachment;
  const remove = element('button', object ? 'scene-link' : '');
  remove.type = 'button';
  remove.dataset.removeMedia = id;
  remove.title = msg.common.delete(file.name);
  remove.setAttribute('aria-label', remove.title);
  remove.innerHTML = renderGlyph(Close, 14);
  if (object || folder || attachment.demo) {
    const name = element('span', '', file.name);
    name.translate = false;
    remove.prepend(name);
    remove.insertAdjacentHTML('afterbegin', renderGlyph(object ? Cube : FileText, 16));
    return remove;
  }

  const group = element('div', 'rua-reference');
  const reference = frame?.reference ?? {};
  const selection = reference.marks?.[0];
  const label = video
    ? file.name
    : selection?.box
      ? locale === 'zh'
        ? '框选'
        : 'Box'
      : selection?.point
        ? locale === 'zh'
          ? '标注点'
          : 'Point'
        : reference.seconds != null
          ? reference.seconds.toFixed(2) + ' s'
          : locale === 'zh'
            ? '图片'
            : 'Image';
  const mark = element('button', '', selection ? label : '');
  mark.type = 'button';
  mark.title = selection?.note || reference.camera || file.name;
  mark.dataset.previewLabel = msg.notebook.preview + ' · ' + label;
  mark.setAttribute('aria-haspopup', 'dialog');
  if (!selection) {
    const src = poster || preview;
    if (src) {
      const image = element('img', '');
      image.alt = '';
      image.src = src;
      mark.append(image);
      mark.classList.add('reference-thumbnail');
    }
    if (video) {
      mark.insertAdjacentHTML('beforeend', renderGlyph(Play, 16, { theme: 'filled' }));
      if (!src) mark.append(element('span', '', label));
    }
  }
  if (!video) {
    const badge = element('b', '');
    if (selection) {
      badge.style.background = selection.color;
      badge.style.color = '#10141d';
    }
    mark.append(badge);
  }
  group.append(mark, remove);
  return group;
}

export function attachmentStrip(form, edit, capture, linkObject) {
  const strip = form.querySelector('.studio-attachments');
  const nodes = new Map();
  const scroll = horizontalWheel(strip);
  return (attachments, busy, preview, object) => {
    const rows = [];
    if (preview && !attachments.some((a) => a.previewId === preview.id)) {
      rows.push({
        key: 'camera:' + preview.id,
        label: preview.label,
        icon: Camera,
        action: () => capture(preview),
      });
    }
    if (object && !attachments.some((a) => a.id === object.id)) {
      rows.push({
        key: 'object:' + object.id,
        label: object.name,
        icon: Cube,
        action: () => linkObject(object),
      });
    }
    const reveal = rows.some((row) => !nodes.has(row.key));
    let number = 0;
    attachments.forEach((attachment, i) => {
      rows.push({ key: attachment.id, attachment, i });
    });
    function render({ attachment, i, label, icon, action }, node) {
      if (!attachment) {
        node ??= button(label, icon, action, element('span', '', label));
        node.classList.add('scene-link', 'suggested');
        node.onclick = action;
        if (icon === Camera) {
          node.classList.add('camera-link');
          node.title = preview.id;
        }
      } else node ??= chip(attachment);
      if (node.matches('button')) {
        node.disabled = busy;
        return node;
      }
      const [mark, remove] = node.children;
      mark.disabled = remove.disabled = busy;
      mark.onclick = () => edit(attachment.original, i);
      const badge = mark.querySelector('b');
      if (badge) {
        number++;
        if (badge.textContent !== String(number)) badge.textContent = number;
      }
      mark.setAttribute('aria-label', mark.dataset.previewLabel + (badge ? ' ' + number : ''));
      return node;
    }
    updateKeyedList(strip, nodes, rows, (row) => row.key, render, 'x');
    if (reveal) scroll(0);
  };
}
