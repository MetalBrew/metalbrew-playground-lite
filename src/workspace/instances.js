import { modelSource } from './assets.js';

const tabletop = import.meta.glob('../scenes/shared/models/tabletop/**/world.xml', {
  query: '?raw',
  import: 'default',
});
async function template(robot) {
  const lift = robot.model === 'semi_lv1_lift';
  const world = lift
    ? '<include file="/assets/models/lift.xml" />'
    : await tabletop[
        '../scenes/shared/models/tabletop/' + (robot.effector === 'hand' ? 'hand/' : '') + 'world.xml'
      ]();
  const files = new Map([
    ['playground.json', '{"scene":"scene/models/world.xml"}'],
    ['scene/models/world.xml', world],
    ['scene/models/meshes.xml', ''],
  ]);
  return new DOMParser().parseFromString(await modelSource({ files }, ''), 'application/xml');
}

const refs = /^(?:name|joint[12]?|body[12]?|site[12]?|geom[12]?|target|tendon|actuator|objname|refname)$/;
function place(root, robot) {
  if (robot.pos) root.setAttribute('pos', robot.pos.join(' '));
  if (robot.quat) root.setAttribute('quat', robot.quat.join(' '));
}
const sections = 'contact > *, equality > *, actuator > *, sensor > *, tendon > *';
function extract(doc) {
  const root = doc.querySelector('worldbody > body[name="lift_mast"], worldbody > body[name="base_link"]');
  if (!root) return;
  const names = new Set([root, ...root.querySelectorAll('[name]')].map((n) => n.getAttribute('name')));
  const links = [];
  for (const node of doc.querySelectorAll(sections)) {
    if (
      ![node, ...node.querySelectorAll('*')].some((child) =>
        [...child.attributes].some((a) => a.name !== 'name' && refs.test(a.name) && names.has(a.value)),
      )
    )
      continue;
    const name = node.getAttribute('name');
    if (name) names.add(name);
    const joint = node.getAttribute('joint');
    if (
      !name?.startsWith('motion/') &&
      !(node.parentNode.tagName === 'actuator' && joint && !joint.includes('/') && joint !== 'lift_joint')
    ) {
      links.push([node.parentNode.tagName, node]);
    }
    node.remove();
  }
  root.remove();
  const key =
    root.getAttribute('name') === 'lift_mast'
      ? 'semi_lv1_lift/gripper'
      : 'semi_lv1/' + (names.has('left/dm_left_gripper_drive_joint') ? 'gripper' : 'hand');
  return { root, names, links, key };
}

function deviceJoints(doc, section, root, { id, model }) {
  function joint(body, name, axis, range, type = 'hinge') {
    const node = doc.createElement('joint');
    for (const [key, value] of Object.entries({ name: id + '/' + name, type, axis, range }))
      node.setAttribute(key, value);
    const parent = body === 'base_link' ? root : root.querySelector('body[name="' + id + '/' + body + '"]');
    parent.append(node);
  }
  joint('head_yaw_link', 'head_yaw_joint', '0 0 1', '-2.618 2.618');
  joint('head_pitch_link', 'head_pitch_joint', '0 1 0', '-1.57 1.57');
  if (model === 'semi_lv1_lift') {
    joint('base_link', 'lift_joint', '0 0 1', '0 0.3', 'slide');
    const lift = doc.createElement('motor');
    lift.setAttribute('name', id + '/lift');
    lift.setAttribute('joint', id + '/lift_joint');
    section('actuator').append(lift);
  }
}

export async function assemble(xml, robots, additions) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const world = doc.querySelector('worldbody');
  if (!world || doc.querySelector('parsererror')) throw Error('Invalid world.xml');
  function section(tag) {
    let node = doc.querySelector('mujoco > ' + tag);
    if (!node) doc.documentElement.append((node = doc.createElement(tag)));
    return node;
  }
  const assets = section('asset');
  const cache = new Map();
  const local = extract(doc);
  if (local) cache.set(local.key, local);
  async function load(robot) {
    const key = robot.model + '/' + robot.effector;
    if (!cache.has(key)) {
      const source =
        robot.model === 'semi_lv1' && additions?.alternate && robot.effector === additions.alternateTool
          ? new DOMParser().parseFromString(additions.alternate, 'application/xml')
          : await template(robot);
      for (const node of source.querySelectorAll('[class], [childclass]')) {
        for (const attr of ['class', 'childclass'])
          if (node.hasAttribute(attr)) {
            node.setAttribute(attr, key + '/' + node.getAttribute(attr));
          }
      }
      for (const [tag, attr] of [
        ['asset', 'name'],
        ['default', 'class'],
      ]) {
        const parent = section(tag);
        const used = new Set([...parent.children].map((child) => child.getAttribute(attr)));
        for (const node of source.querySelectorAll('mujoco > ' + tag + ' > *')) {
          const name = node.getAttribute(attr);
          if (name && !used.has(name)) parent.append(node.cloneNode(true));
          used.add(name);
        }
      }
      const other = extract(source);
      if (other?.key !== key) throw Error('Missing robot template for ' + key);
      cache.set(key, other);
    }
    return cache.get(key);
  }
  for (const robot of robots) {
    const device = robot.tools;
    const template = device
      ? {
          model: 'semi_lv1',
          effector: device.left === 'wuji_hand2' && device.right === 'wuji_hand2' ? 'hand' : 'gripper',
        }
      : robot;
    const source = await load(template);
    function scoped(node, names = source.names) {
      const copy = node.cloneNode(true);
      for (const child of [copy, ...copy.querySelectorAll('*')]) {
        for (const attr of child.attributes)
          if (refs.test(attr.name) && names.has(attr.value)) attr.value = robot.id + '/' + attr.value;
      }
      return copy;
    }
    const body = scoped(source.root);
    let links = source.links;
    if (device) {
      deviceJoints(doc, section, body, robot);
      for (const [side, tool] of Object.entries(device)) {
        if (tool && (tool === 'wuji_hand2') === (template.effector === 'hand')) continue;
        const belongs = ([, node]) =>
          [...node.attributes].some((a) => refs.test(a.name) && a.value.startsWith(side + '/'));
        links = links.filter((row) => !belongs(row));
        const wrist = side + '_wrist_pitch_link';
        const mount = body.querySelector('body[name="' + robot.id + '/' + wrist + '"]');
        if (!tool) {
          mount.querySelector('body[name^="' + robot.id + '/' + side + '/"]')?.remove();
          continue;
        }
        const hand = await load({ ...template, effector: 'hand' });
        mount.replaceWith(scoped(hand.root.querySelector('body[name="' + wrist + '"]'), hand.names));
        for (const [tag, node] of hand.links.filter(belongs)) section(tag).append(scoped(node, hand.names));
      }
    }
    place(body, robot);
    world.append(body);
    for (const [tag, node] of links) section(tag).append(scoped(node));
    if (additions) {
      const motors = section('actuator');
      for (const joint of source.root.querySelectorAll('joint[name]')) {
        const name = joint.getAttribute('name');
        if (name.includes('/') || name === 'lift_joint') continue;
        const motor = doc.createElement('general');
        motor.setAttribute('name', robot.id + '/' + name);
        motor.setAttribute('joint', robot.id + '/' + name);
        motor.setAttribute('biastype', 'affine');
        motors.append(motor);
      }
    }
  }
  if (additions) {
    for (const node of additions.assets) assets.append(node);
    for (const node of additions.bodies) {
      if (node.tagName === 'body') world.append(node);
      else {
        const body = doc.createElement('body');
        body.append(node);
        world.append(body);
      }
    }
    for (const node of additions.constraints) section(node.tagName).append(...node.children);
  }
  return new XMLSerializer().serializeToString(doc);
}
