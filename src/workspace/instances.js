import { robotTemplate } from './assets.js';

function mount(doc, mounts, robot) {
  const base = doc.querySelector('body[name="base_link"]');
  for (const rule of mounts.children) {
    const tool = rule.getAttribute('effector');
    if (tool && tool !== robot.effector) continue;
    if (rule.tagName === 'equality' || rule.tagName === 'contact') {
      const group =
        doc.querySelector(rule.tagName) ?? doc.documentElement.appendChild(doc.createElement(rule.tagName));
      group.append(...rule.cloneNode(true).children);
      continue;
    }
    const tag = rule.hasAttribute('geom') ? 'geom' : 'body';
    const name = rule.getAttribute(tag);
    const node =
      !name || name === 'base_link' ? base : base.querySelector(tag + '[name="' + CSS.escape(name) + '"]');
    if (!node) continue;
    if (rule.tagName === 'attach') {
      const child = rule.firstElementChild.cloneNode(true);
      if (rule.getAttribute('exclude') === 'siblings') {
        for (const sibling of node.querySelectorAll('body[name]')) {
          const exclude = doc.createElement('exclude');
          exclude.setAttribute('body1', sibling.getAttribute('name'));
          exclude.setAttribute('body2', child.getAttribute('name'));
          doc.querySelector('contact').append(exclude);
        }
      }
      node.append(child);
    } else if (rule.tagName === 'set') {
      for (const key of ['pos', 'quat', 'size'])
        if (rule.hasAttribute(key)) node.setAttribute(key, rule.getAttribute(key));
    } else if (rule.tagName === 'contact-mask') {
      for (const geom of node.querySelectorAll('geom:not([contype="0"])'))
        geom.setAttribute(
          'conaffinity',
          (geom.getAttribute('conaffinity') ?? 1) | Number(rule.getAttribute('bits')),
        );
    } else throw Error('Unknown mount rule: ' + rule.tagName);
  }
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
  const links = [...doc.querySelectorAll(sections)].map((node) => {
    if (node.hasAttribute('name')) names.add(node.getAttribute('name'));
    return [node.parentNode.tagName, node];
  });
  return { root, names, links };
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
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const world = doc.querySelector('worldbody');
  if (!world || doc.querySelector('parsererror')) throw Error('Invalid world.xml');
  function section(tag) {
    let node = doc.querySelector('mujoco > ' + tag);
    if (!node) doc.documentElement.append((node = doc.createElement(tag)));
    return node;
  }
  const assets = section('asset');
  const cache = new Map();
  const mounts =
    additions?.mounts && parser.parseFromString(additions.mounts, 'application/xml').documentElement;
  if (mounts && mounts.tagName !== 'mounts') throw Error('Invalid mounts.xml');
  const options = section('option');
  options.setAttribute('solver', 'Newton');
  options.setAttribute('iterations', '100');
  options.setAttribute('integrator', 'discrete');
  options.setAttribute('timestep', '0.001');
  options.setAttribute('tolerance', '1e-10');
  options.querySelector('flag')?.removeAttribute('warmstart');
  // Workcell exports omit these defaults, including workcells with a lift.
  if (additions && (additions.mode === 'workcell' || robots.some((r) => r.model === 'semi_lv1'))) {
    const defaults = { cone: 'elliptic', impratio: '5' };
    for (const [key, value] of Object.entries(defaults))
      if (!options.hasAttribute(key)) options.setAttribute(key, value);
  }
  async function load(robot) {
    const key = robot.model + '/' + robot.effector;
    if (!cache.has(key)) {
      const source = parser.parseFromString(await robotTemplate(robot), 'application/xml');
      if (mounts && robot.model === 'semi_lv1') mount(source, mounts, robot);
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
      if (!other) throw Error('Missing robot template for ' + key);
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
    if (device) deviceJoints(doc, section, body, robot);
    if (device && template.effector === 'gripper') {
      for (const [side, tool] of Object.entries(device)) {
        if (tool === 'gripper') continue;
        const wrist = side + '_wrist_pitch_link';
        const mount = body.querySelector('body[name="' + robot.id + '/' + wrist + '"]');
        const belongs = ([, node]) =>
          [...node.attributes].some((a) => refs.test(a.name) && a.value.startsWith(side + '/'));
        links = links.filter((row) => !belongs(row));
        if (tool === 'wuji_hand2') {
          const hand = await load({ ...template, effector: 'hand' });
          mount.replaceWith(scoped(hand.root.querySelector('body[name="' + wrist + '"]'), hand.names));
          for (const [tag, node] of hand.links.filter(belongs)) section(tag).append(scoped(node, hand.names));
          continue;
        }
        const prefix = robot.id + '/' + side;
        mount.querySelector('body[name^="' + prefix + '/"]').remove();
        if (!tool) {
          const inertia = mount.querySelector(':scope > inertial');
          inertia.setAttribute('mass', '1e-15');
          inertia.setAttribute('diaginertia', '1e-14 1e-14 1e-14');
          continue;
        }
        const xml = await robotTemplate({ effector: tool });
        const paddle = parser.parseFromString(xml, 'application/xml');
        const blade = paddle.querySelector('body');
        if (!assets.querySelector('mesh[name="dm4310_paddle_blade"]'))
          assets.append(paddle.querySelector('mesh'));
        blade.setAttribute('name', prefix + '_paddle');
        if (side === 'right') blade.setAttribute('quat', '0 1 0 0');
        blade.querySelector('site').setAttribute('name', prefix + '_tcp');
        mount.append(blade);
        const exclude = doc.createElement('exclude');
        exclude.setAttribute('body1', prefix + '_paddle');
        exclude.setAttribute('body2', prefix + '_wrist_roll_link');
        section('contact').append(exclude);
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
  if (robots.some((robot) => robot.tools)) {
    const used = new Set([...doc.querySelectorAll('[mesh]')].map((node) => node.getAttribute('mesh')));
    for (const mesh of assets.querySelectorAll('mesh[name]'))
      if (!used.has(mesh.getAttribute('name'))) mesh.remove();
  }
  return new XMLSerializer().serializeToString(doc);
}
