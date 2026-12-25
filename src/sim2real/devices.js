import { assemble } from '../workspace/instances.js';

let sequence = 0;

export function prepareDevice(info) {
  info.cameras ??= {};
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
  const spec = { id, model: info.model, effector, tools };
  return { id, effector, model: { spec, assets: [] } };
}

export async function prepareModel({ model }) {
  model.xml = await assemble('<mujoco><compiler angle="radian"/><worldbody/></mujoco>', [model.spec]);
}

export function realCameraKey(name) {
  return name === 'observation.images.global' ? 'head_camera' : name.split('.').at(-1) + '_camera';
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
    cameras: Object.keys(info.cameras).map(realCameraKey),
  };
}
