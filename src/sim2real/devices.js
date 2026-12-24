import { assemble } from '../workspace/instances.js';

let sequence = 0;

export async function prepareDevice(info) {
  if (!['semi_lv1', 'semi_lv1_lift'].includes(info.model)) throw Error('Unsupported robot: ' + info.model);
  const tools = {};
  for (const side of ['left', 'right']) {
    const jaw = info.grippers.includes(side),
      hand = info.wuji_hand2.includes(side);
    if (jaw && hand) throw Error('Conflicting end effectors on ' + side);
    tools[side] = jaw ? 'gripper' : hand ? 'wuji_hand2' : null;
  }
  const mixed = info.wuji_hand2.length && info.grippers.length;
  const effector = mixed
    ? 'mixed'
    : info.wuji_hand2.length
      ? 'hand'
      : info.grippers.length
        ? 'gripper'
        : 'none';
  const id = 'R' + ++sequence;
  const spec = {
    id,
    model: 'semi_lv1',
    effector: effector === 'hand' ? 'hand' : 'gripper',
    handSide: mixed ? info.wuji_hand2[0] : null,
  };
  const xml = await assemble('<mujoco><compiler angle="radian"/><worldbody/></mujoco>', [spec]);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  function joint(body, name, axis, range, type = 'hinge') {
    const node = doc.createElement('joint');
    for (const [key, value] of Object.entries({ name: id + '/' + name, type, axis, range }))
      node.setAttribute(key, value);
    doc.querySelector('body[name="' + id + '/' + body + '"]').append(node);
  }
  joint('head_yaw_link', 'head_yaw_joint', '0 0 1', '-2.618 2.618');
  joint('head_pitch_link', 'head_pitch_joint', '0 1 0', '-1.57 1.57');
  if (info.model === 'semi_lv1_lift') {
    joint('base_link', 'lift_joint', '0 0 1', '0 0.3', 'slide');
    const lift = doc.createElement('motor');
    lift.setAttribute('name', id + '/lift');
    lift.setAttribute('joint', id + '/lift_joint');
    doc.querySelector('actuator').append(lift);
  }
  for (const [side, tool] of Object.entries(tools)) {
    if (!tool) doc.querySelector('site[name="' + id + '/' + side + '_tcp"]')?.remove();
  }
  const model = {
    spec: { id, model: info.model, effector, tools },
    xml: new XMLSerializer().serializeToString(doc),
    assets: [],
  };
  return { id, effector, model };
}

export function realRobot({ id, info, effector, model }) {
  return {
    id,
    identity: id,
    model: info.model,
    effector,
    tools: model.spec.tools,
    color: '#818cf8',
    deviceId: info.id,
    address: info.link.address,
    ethernet: info.link.ethernet,
    controlAllowed: info.controlAllowed,
    cameras: Object.keys(info.cameras).map((key) =>
      key === 'observation.images.global' ? 'head_camera' : key.split('.').at(-1) + '_camera',
    ),
  };
}
