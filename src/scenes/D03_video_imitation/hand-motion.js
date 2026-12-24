import { msg } from '../../locales/index.js';
import { fingerChains } from '../../gesture/landmarks.js';
import { clamp, difference, dot, fitDirections } from './direction-fit.js';
import {
  adjacentSpread,
  commonSpread,
  distalAllowance,
  distalCoupling,
  fingerFlexion,
  fingerSpread,
  spreadCoupling,
  thumbFlexion,
} from './hand-anatomy.js';
import { handAxes } from './hand-depth.js';
import { handFrameSize, handObservationSize } from './hand-skeleton.js';

const fingers = ['thumb', 'index_finger', 'middle_finger', 'ring_finger', 'pinky'];
const thumbAxes = ['cmc_flex', 'cmc_abd', 'mcp', 'ip'];
const fingerAxes = ['mcp_flex', 'mcp_abd', 'pip', 'dip'];

export function createHandMotion(mj, model, data, limits, initial, kinematics, addConstraint, robot) {
  const lookup = (kind, name) => {
    const id = mj.mj_name2id(model, mj.mjtObj[`mjOBJ_${kind}`].value, name);
    if (id < 0) throw new Error(msg.imitation.missing(name));
    return id;
  };
  const hands = ['left', 'right'].map((side) => {
    const drive = `dm_${side}_gripper_drive_joint`;
    const jaw = robot.joint_names.includes(drive);
    const prefix = `${side}/${side[0]}_`,
      body = lookup('BODY', jaw ? `${side}/dm_${side}_gripper_base` : `${prefix}wrist`);
    const basis = (matrices) =>
      [0, 1, 2].map((axis) => [0, 1, 2].map((row) => matrices[9 * body + row * 3 + axis]));
    const wrist = ['roll', 'yaw', 'pitch'].map((axis) => limits(`${side}_wrist_${axis}_joint`));
    if (jaw) {
      const tcp = 3 * lookup('SITE', side + '_tcp');
      const geometry = (positions, anchors, matrices) => {
        const [x, y, z] = basis(matrices);
        const wrist = Array.from(positions.subarray(3 * body, 3 * body + 3));
        const palm = Array.from(data.site_xpos.subarray(tcp, tcp + 3));
        return { wrist, palm, axes: [z, y, x.map((value) => -value)] };
      };
      return { wrist, geometry, drive: limits(drive), digits: [] };
    }
    const digits = fingers.map((name, i) => {
      const names = (i === 0 ? thumbAxes : fingerAxes).map((axis) => `${prefix}${name}_${axis}`);
      const bounds = names.map(limits);
      const restrict = (joint, [minimum, maximum]) => {
        const [address, lower, upper] = bounds[joint];
        bounds[joint] = [address, Math.max(minimum, lower), Math.min(maximum, upper)];
      };
      if (i) {
        const spread = fingerSpread[i - 1];
        [0, 2, 3].forEach((axis, j) => restrict(axis, fingerFlexion[j]));
        restrict(1, [-spread, spread]);
        const [mcp, lateral, pip, dip] = bounds.map(([address]) => address);
        addConstraint(
          [
            [dip, 1],
            [pip, -distalCoupling],
          ],
          -Infinity,
          distalAllowance,
        );
        for (const sign of [-1, 1]) {
          addConstraint(
            [
              [lateral, sign],
              [mcp, spreadCoupling[0]],
              [pip, spreadCoupling[1]],
            ],
            -Infinity,
            spread,
          );
        }
      } else {
        restrict(2, thumbFlexion[1]);
        restrict(3, thumbFlexion[2]);
      }
      const joints = names.slice(1).map((joint) => 3 * lookup('JOINT', joint));
      const tip = 3 * lookup('SITE', `${prefix}${name}_tip`);
      const measure = () => {
        const axes = basis(data.xmat),
          anchors = data.xanchor,
          tips = data.site_xpos;
        const bones = [
          difference(anchors, joints[1], joints[0]),
          difference(anchors, joints[2], joints[1]),
          [0, 1, 2].map((k) => tips[tip + k] - anchors[joints[2] + k]),
        ];
        return { axes, bones };
      };
      return { bounds, measure, base: joints[0] };
    });
    const lateral = digits.slice(1).map(({ bounds }) => bounds[1][0]);
    addConstraint(
      lateral.map((address) => [address, 0.25]),
      -commonSpread,
      commonSpread,
    );
    lateral.slice(1).forEach((address, i) => {
      addConstraint(
        [
          [lateral[i], 1],
          [address, -1],
        ],
        -adjacentSpread,
        adjacentSpread,
      );
    });
    const knuckles = digits.slice(1).map(({ base }) => base);
    const geometry = (positions, anchors, matrices) => {
      const wrist = Array.from(positions.subarray(3 * body, 3 * body + 3));
      const palm = wrist.map(
        (value, axis) =>
          0.25 * value + knuckles.reduce((sum, joint) => sum + anchors[joint + axis], 0) * 0.1875,
      );
      return { wrist, palm, axes: basis(matrices) };
    };
    return { wrist, digits, geometry };
  });

  function fingerObjective(bones, axes, projectionWeight) {
    const lengths = bones.map((bone) => Math.hypot(...bone));
    const scale = projectionWeight / lengths.reduce((sum, length) => sum + length, 0);
    const image = [0, 0];
    const directions = bones.flatMap((bone, i) => axes.map((axis) => dot(axis, bone) / lengths[i]));
    return directions.concat(
      bones.flatMap((bone) => {
        image[0] += bone[1] * scale;
        image[1] += bone[2] * scale;
        return image.slice();
      }),
    );
  }

  function observe(frames, frame) {
    return hands.map((_, side) => {
      const offset = frame * handFrameSize + side * handObservationSize;
      const score = frames?.[offset] || 0;
      const points = score ? frames.subarray(offset + 1, offset + handObservationSize) : null;
      const axes = points && handAxes(points);
      return axes ? { points, axes, score } : null;
    });
  }

  function fitFingers(observations, previous) {
    const fingers = [];
    hands.forEach(({ digits, drive }, side) => {
      const observation = observations[side];
      if (drive) {
        const [address, min, max] = drive;
        let target = initial[address];
        if (observation) {
          const { points } = observation;
          const gap = Math.hypot(...difference(points, 12, 24));
          const span = Math.hypot(...difference(points, 15, 51));
          target = min + (max - min) * clamp((1.25 - gap / span) / 1.1, 0, 1);
        }
        data.qpos[address] += (target - data.qpos[address]) * (observation ? 0.65 : 0.14);
        return;
      }
      if (!observation) {
        for (const { bounds } of digits)
          for (const [address] of bounds) {
            data.qpos[address] += (initial[address] - data.qpos[address]) * 0.14;
          }
        return;
      }
      const { points, axes, score } = observation;
      const continuity = 0.045 + (1 - score) * 0.46;
      digits.forEach(({ bounds, measure }, i) => {
        const chain = fingerChains[i];
        const bones = chain.slice(1).map((joint, j) => difference(points, joint * 3, chain[j] * 3));
        if (
          bones.some((bone) => Math.hypot(...bone) < 0.035) ||
          bones.reduce((sum, bone) => sum + Math.hypot(...bone), 0) > 2.45
        )
          return;
        const projectionWeight = 1.3 * score;
        const target = fingerObjective(bones, axes, projectionWeight);
        const measureFinger = () => {
          const observed = measure();
          return fingerObjective(observed.bones, observed.axes, projectionWeight);
        };
        fingers.push({
          bounds,
          target,
          measure: measureFinger,
          damping: 0.06,
          continuity,
          rest: [0.004, 0.009, 0.003, 0.003],
        });
      });
    });
    fitDirections(data, kinematics, fingers, previous, 5);
  }
  return {
    hands,
    observe,
    fitFingers,
    bounds: hands.flatMap(({ wrist, digits, drive }) =>
      drive ? [...wrist, drive] : [...wrist, ...digits.flatMap(({ bounds }) => bounds)],
    ),
  };
}
