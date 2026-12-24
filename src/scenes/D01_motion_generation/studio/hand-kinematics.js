import { msg } from '../../../locales/index.js';
import { Matrix3, Vector3 } from 'three';

const flex = msg.kinematics.flex;
const spread = msg.kinematics.side;
const fingerJoints = [
  ['mcp_flex', msg.kinematics.mcpFlex, flex],
  ['mcp_abd', msg.kinematics.mcpSide, spread],
  ['pip', msg.kinematics.pip, flex],
  ['dip', msg.kinematics.dip, flex],
];
const fingers = {
  thumb: [
    msg.contact.thumb,
    'thumb',
    [
      ['cmc_flex', msg.kinematics.cmcFlex, msg.kinematics.thumbFlex],
      ['cmc_abd', msg.kinematics.cmcSide, msg.kinematics.thumbSide],
      ['mcp', msg.kinematics.mcpFlex, flex],
      ['ip', msg.kinematics.ip, flex],
    ],
  ],
  index: [msg.contact.index, 'index_finger', fingerJoints],
  middle: [msg.contact.middle, 'middle_finger', fingerJoints],
  ring: [msg.contact.ring, 'ring_finger', fingerJoints],
  pinky: [msg.contact.little, 'pinky', fingerJoints],
};

export function studioRobot(mj, { model, data, meta: { robot, controlled_q } }) {
  const vector = (values, i) => new Vector3().fromArray(values, 3 * i);
  const lookup = (type, name) => {
    const id = mj.mj_name2id(model, type.value, name);
    if (id < 0) throw new Error(msg.imitation.missing(name));
    return id;
  };
  const { mjOBJ_BODY, mjOBJ_JOINT, mjOBJ_SITE } = mj.mjtObj;
  const indices = new Map(robot.joint_names.map((name, index) => [name, index]));
  const landmarks = {
    base: lookup(mjOBJ_BODY, 'base_link'),
    waist: lookup(mjOBJ_BODY, 'waist_pitch_link'),
    head: lookup(mjOBJ_BODY, 'head_pitch_link'),
  };
  const palmIds = {},
    tipIds = {};
  let query;
  const hands = Object.fromEntries(
    ['left', 'right'].map((side) => {
      const prefix = `${side}/${side[0]}_`;
      const drive = `dm_${side}_gripper_drive_joint`;
      const jaw = indices.has(drive);
      const palm_body = jaw ? `${side}/dm_${side}_gripper_base` : `${prefix}wrist`;
      const palm = lookup(mjOBJ_BODY, palm_body);
      palmIds[side] = palm;
      tipIds[side] = {};
      landmarks[`${side}_shoulder`] = lookup(mjOBJ_BODY, `${side}_shoulder_pitch_link`);
      landmarks[`${side}_elbow`] = lookup(mjOBJ_BODY, `${side}_elbow_link`);
      if (jaw) {
        tipIds[side].tcp = lookup(mjOBJ_SITE, side + '_tcp');
        return [side, { palm_body, drive, column: indices.get(drive) }];
      }
      const origin = vector(data.xpos, palm);
      const worldToPalm = new Matrix3().fromArray(data.xmat, 9 * palm);
      const digits = Object.fromEntries(
        Object.entries(fingers).map(([finger, [label, stem, chain]]) => {
          const site = lookup(mjOBJ_SITE, `${prefix}${stem}_tip`);
          tipIds[side][finger] = site;
          const tip = vector(data.site_xpos, site);
          const anchors = [];
          const joints = chain.map(([suffix, meaning, direction]) => {
            const name = `${prefix}${stem}_${suffix}`;
            const column = indices.get(name);
            if (column === undefined) throw new Error(msg.kinematics.missingColumns(name));
            const id = lookup(mjOBJ_JOINT, name);
            const anchor = vector(data.xanchor, id);
            anchors.push(anchor);
            return {
              name,
              column,
              meaning,
              direction,
              pivot_in_body: vector(model.jnt_pos, id).toArray(),
              tip_derivative_at_home_in_palm: vector(data.xaxis, id)
                .cross(tip.clone().sub(anchor))
                .applyMatrix3(worldToPalm)
                .toArray(),
            };
          });
          const tip_body = mj.mj_id2name(model, mjOBJ_BODY.value, model.site_bodyid[site]);
          if (tip_body !== robot.kinematics[joints.at(-1).column].body)
            throw new Error(msg.kinematics.chain(prefix, stem));
          return [
            finger,
            {
              label,
              joints,
              tip_body,
              tip_in_body: vector(model.site_pos, site).toArray(),
              tip_at_home_in_palm: tip.clone().sub(origin).applyMatrix3(worldToPalm).toArray(),
              segment_lengths: anchors.map((anchor, i) => anchor.distanceTo(anchors[i + 1] ?? tip)),
            },
          ];
        }),
      );
      return [side, { palm_body, fingers: digits }];
    }),
  );
  function measurePose(angles) {
    if (!angles || typeof angles !== 'object' || Array.isArray(angles)) throw new Error(msg.kinematics.pose);
    const pose = robot.home.slice();
    for (const [name, value] of Object.entries(angles)) {
      const column = indices.get(name);
      if (column === undefined) throw new Error(msg.direct.unknownJoint(name));
      if (!Number.isFinite(value) || value < robot.lower[column] || value > robot.upper[column])
        throw new Error(msg.kinematics.limits(name));
      pose[column] = value;
    }
    query ??= new mj.MjData(model);
    const { qpos, xpos, xmat, site_xpos } = query;
    controlled_q.forEach((index, column) => {
      qpos[index] = pose[column];
    });
    mj.mj_kinematics(model, query);
    const baseHeight = xpos[3 * landmarks.base + 2];
    const round = (v) => v.toArray().map((value) => Number(value.toFixed(4)));
    const position = (values, id) => {
      const point = vector(values, id);
      point.z -= baseHeight;
      return round(point);
    };
    const sides = Object.fromEntries(
      Object.entries(palmIds).map(([side, palm]) => {
        if (hands[side].drive)
          return [side, { tcp: position(site_xpos, tipIds[side].tcp), drive: pose[hands[side].column] }];
        const worldToPalm = new Matrix3().fromArray(xmat, 9 * palm);
        const palmToWorld = worldToPalm.clone().transpose();
        const origin = vector(xpos, palm);
        const direction = (x, y, z) => round(new Vector3(x, y, z).applyMatrix3(palmToWorld));
        return [
          side,
          {
            palm: position(xpos, palm),
            normal: direction(0, side === 'left' ? -1 : 1, 0),
            finger_direction: direction(0, 0, -1),
            fingertips: Object.fromEntries(
              Object.entries(tipIds[side]).map(([digit, site]) => [digit, position(site_xpos, site)]),
            ),
            fingertips_in_palm: Object.fromEntries(
              Object.entries(tipIds[side]).map(([digit, site]) => [
                digit,
                round(vector(site_xpos, site).sub(origin).applyMatrix3(worldToPalm)),
              ]),
            ),
          },
        ];
      }),
    );
    const head = 9 * landmarks.head;
    return {
      landmarks: Object.fromEntries(
        Object.entries(landmarks).map(([name, id]) => [name, position(xpos, id)]),
      ),
      head_forward: round(new Vector3(xmat[head], xmat[head + 3], xmat[head + 6])),
      hands: sides,
    };
  }

  return { robot: { ...robot, hands }, measurePose };
}
