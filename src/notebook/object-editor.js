import Check from '@icon-park/svg/es/icons/Check';
import Close from '@icon-park/svg/es/icons/Close';
import Code from '@icon-park/svg/es/icons/Code';
import Cube from '@icon-park/svg/es/icons/Cube';
import { locale, msg } from '../locales/index.js';
import { button, element } from '../ui/controls.js';
import { setPressed } from '../ui/choice-state.js';
import { showPanel } from '../ui/floating-panel.js';
import { glyph } from '../ui/lite-icons.js';
import { fragments, modelFolder } from '../workspace/assets.js';

const t = (zh, en) => (locale === 'zh' ? zh : en);
const serialize = (node) => new XMLSerializer().serializeToString(node);
function parse(text) {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.doctype || xml.querySelector('parsererror')) throw Error(t('无效的 MJCF', 'Invalid MJCF'));
  return xml;
}

// Use editable files only. A shared prop becomes local only when its body is edited.
export function objectSource(project, object) {
  const { scene, objects } = JSON.parse(project.files.get('playground.json'));
  const originals = new Map();
  const documents = new Map();
  let body, path;
  function visit(file) {
    const text = project.files.get(file);
    if (documents.has(file) || typeof text !== 'string') return;
    const xml = parse(text);
    originals.set(file, text);
    documents.set(file, xml);
    if (!object.name) return;
    body = [...xml.querySelectorAll('body')].find((node) => node.getAttribute('name') === object.name);
    if (body) {
      path = file;
      return;
    }
    for (const include of xml.querySelectorAll('include')) {
      const source = include.getAttribute('file');
      if (file === objects && fragments.has(source)) {
        const prop = parse(fragments.get(source)).documentElement;
        for (const key of ['name', 'pos'])
          if (include.hasAttribute(key)) prop.setAttribute(key, include.getAttribute(key));
        if (prop.getAttribute('name') === object.name) {
          body = prop;
          path = file;
          include.replaceWith(body);
        }
      } else if (!source.startsWith('/assets/')) visit(modelFolder + source);
      if (body) return;
    }
  }
  visit(scene);
  if (!body) visit(objects);
  const initial = body && serialize(body);
  function changes({ xml, gravity }) {
    const changed = new Map();
    const drafts = new Map();
    function copy(file) {
      if (!drafts.has(file)) drafts.set(file, documents.get(file).cloneNode(true));
      return drafts.get(file);
    }
    function write(file) {
      const before = originals.get(file);
      if (project.files.get(file) !== before)
        throw Error(t('文件已更改，请重新打开', 'File changed. Reopen the panel.'));
      const after = serialize(copy(file));
      changed.set(file, before.includes('\r\n') ? after.replaceAll('\n', '\r\n') : after);
    }
    if (initial && xml !== initial) {
      const next = parse(xml).documentElement;
      if (next.tagName !== 'body' || next.getAttribute('name') !== object.name)
        throw Error(t('请保留物体名称', 'Keep the original body name'));
      const target = [...copy(path).querySelectorAll('body')].find(
        (node) => node.getAttribute('name') === object.name,
      );
      target.replaceWith(next);
      write(path);
    }
    if (gravity) {
      const world = copy(scene);
      let option = world.querySelector('mujoco > option');
      if (!option) world.documentElement.prepend((option = world.createElement('option')));
      option.setAttribute('gravity', gravity.join(' '));
      write(scene);
    }
    return changed;
  }
  return { body, path, initial, changes };
}

export function editObject(trigger, object, source, gravity, apply, dismiss) {
  const panel = element('form', 'object-panel');
  panel.setAttribute('aria-label', object.name);
  const title = element('header', '');
  title.innerHTML = glyph(Cube, 18);
  const name = element('strong', '', object.name || '#' + object.body);
  const code = button(t('编辑 MJCF', 'Edit MJCF'), Code, toggle);
  const save = button(t('应用', 'Apply'), Check);
  save.classList.add('primary');
  save.type = 'submit';
  title.append(name, code, button(msg.createMode.cancel, Close, dismiss), save);
  const grid = element('div', 'object-fields');
  const editor = element('textarea', '');
  editor.spellcheck = false;
  editor.wrap = 'off';
  editor.setAttribute('aria-label', 'MJCF');
  const error = element('small', 'object-error');
  error.role = 'alert';
  const { initial, path } = source;
  name.title = path ?? name.textContent;
  editor.hidden = true;
  code.disabled = !initial;
  setPressed(code, false);
  const row = (label, values, unit, parent = grid) => {
    const line = element('div', 'object-row');
    line.append(element('span', '', label));
    const inputs = values.map((v, i) => {
      const input = element('input', '');
      input.type = 'number';
      input.step = 'any';
      input.required = true;
      input.value = String(+v.toPrecision(9));
      input.setAttribute('aria-label', label + (values.length > 1 ? ' ' + 'XYZ'[i] : ''));
      line.append(input);
      return input;
    });
    line.append(element('small', '', unit));
    parent.append(line);
    return inputs;
  };
  const [mass] = row(t('质量', 'Mass'), [object.mass], 'kg');
  mass.min = '0';
  const [comp] = row(t('重力补偿', 'Gravcomp'), [object.gravcomp], '×');
  comp.title = t('1 抵消重力，0 不补偿', '1 cancels gravity, 0 leaves it unchanged');
  const draft = initial && parse(initial).documentElement;
  const inertia = draft?.querySelector(':scope > inertial');
  const geoms = draft?.querySelectorAll(':scope > geom');
  const massNode = inertia ?? (geoms?.length === 1 && geoms[0]);
  mass.disabled = !massNode;
  comp.disabled = !draft;
  if (draft && !massNode)
    mass.title = t('在 MJCF 中分别编辑几何体质量', 'Edit individual geom masses in MJCF');
  const [initialMass, initialComp] = [mass.value, comp.value];
  panel.append(title, grid, editor);
  const gravityInputs = row(t('场景重力', 'Gravity'), gravity, 'm/s²', panel);
  const baseline = gravityInputs.map((i) => i.value);
  panel.append(error);
  function bodyXML() {
    if (!draft) return;
    const body = draft.cloneNode(true);
    if (mass.value !== initialMass && massNode) {
      const node = body.querySelector(inertia ? ':scope > inertial' : ':scope > geom');
      node.removeAttribute('density');
      node.setAttribute('mass', mass.value);
      for (const key of ['diaginertia', 'fullinertia']) {
        if (!node.hasAttribute(key) || !object.mass) continue;
        const vector = node
          .getAttribute(key)
          .trim()
          .split(/\s+/)
          .map((n) => (n * mass.valueAsNumber) / object.mass);
        node.setAttribute(key, vector.join(' '));
      }
    }
    if (comp.value !== initialComp) body.setAttribute('gravcomp', comp.value);
    return serialize(body);
  }
  function toggle() {
    if (editor.hidden) {
      if (!panel.reportValidity()) return;
      editor.value = bodyXML();
    } else if (editor.value !== bodyXML()) {
      error.textContent = t('请应用或撤销 MJCF 修改', 'Apply or undo MJCF edits first');
      return;
    }
    grid.hidden = !grid.hidden;
    editor.hidden = !editor.hidden;
    error.textContent = '';
    setPressed(code, !editor.hidden);
    if (!editor.hidden) editor.focus();
  }
  panel.onsubmit = async (event) => {
    event.preventDefault();
    panel.inert = true;
    error.textContent = '';
    try {
      const changes = source.changes({
        xml: editor.hidden ? bodyXML() : editor.value,
        gravity:
          gravityInputs.some((i, n) => i.value !== baseline[n]) && gravityInputs.map((i) => i.valueAsNumber),
      });
      if (changes.size) await apply(changes);
      dismiss();
    } catch (e) {
      error.textContent = e.message;
      panel.inert = false;
    }
  };
  return showPanel(trigger, panel, dismiss);
}
