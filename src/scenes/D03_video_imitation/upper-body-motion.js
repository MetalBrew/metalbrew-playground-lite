import { msg } from '../../locales/index.js';
import { clamp, cross, dot, fitDirections, unit } from './direction-fit.js';

const armIndices = [
  [11, 12, 13],
  [14, 15, 16],
];
const add = (a, b) => a.map((value, i) => value + b[i]);
const sub = (a, b) => a.map((value, i) => value - b[i]);
const scale = (a, gain) => a.map((value) => value * gain);
const mix = (a, b, weight) => add(scale(a, 1 - weight), scale(b, weight));
const length = (vector) => Math.hypot(...vector);
const distance = (a, b) => length(sub(a, b));
const read = (values, index) => Array.from(values.subarray(index, index + 3));
export const cameraToRobot = ([x, y, z]) => [-z, x, -y];

function torsoAxes(shoulders, root) {
  const center = mix(...shoulders, 0.5);
  const lateral = unit(sub(...shoulders));
  const rise = sub(center, root);
  const up = unit(sub(rise, scale(lateral, dot(rise, lateral))));
  return { center, lateral, up, front: cross(lateral, up) };
}

function sourceFrame(xyz, offset) {
  const point = (index) => cameraToRobot(read(xyz, offset + 3 * index));
  const arms = armIndices.map((indices) => indices.map(point));
  const shoulders = arms.map(([shoulder]) => shoulder);
  const root = point(0),
    head = point(10);
  return { ...torsoAxes(shoulders, root), arms, shoulders, root, head };
}

function dimensions({ center, arms, shoulders, root, head }) {
  return {
    width: distance(...shoulders),
    torso: distance(center, root),
    head: distance(center, head),
    arms: arms.map(([shoulder, elbow, wrist]) => [distance(shoulder, elbow), distance(elbow, wrist)]),
  };
}

function calibrate(xyz) {
  const frames = xyz.length / 51;
  const count = Math.min(frames, 96);
  const samples = Array.from({ length: count }, (_, i) =>
    dimensions(sourceFrame(xyz, Math.floor((i * frames) / count) * 51)),
  );
  const typical = (select) => {
    const values = samples
      .map(select)
      .filter((value) => Number.isFinite(value) && value > 1e-5)
      .sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)] ?? 0;
  };
  const arm = (segment) => typical(({ arms }) => (arms[0][segment] + arms[1][segment]) / 2);
  return {
    width: typical(({ width }) => width),
    torso: typical(({ torso }) => torso),
    head: typical(({ head }) => head),
    arms: armIndices.map((_, i) =>
      [0, 1].map((segment) => typical(({ arms }) => arms[i][segment]) || arm(segment)),
    ),
  };
}

function near(distance, inner, outer) {
  const x = clamp((outer - distance) / (outer - inner), 0, 1);
  return x * x * (3 - 2 * x);
}

function makeTargets(source, human, robot, observations) {
  const { center, lateral, up, front } = source;
  if (length(front) < 0.9 || Math.min(human.width, human.torso, ...human.arms.flat()) <= 0) return null;
  const armScale =
    robot.arms.flat().reduce((sum, value) => sum + value, 0) /
    human.arms.flat().reduce((sum, value) => sum + value, 0);
  const anatomical = (point) => {
    const relative = sub(point, center),
      x = dot(relative, lateral),
      y = dot(relative, up);
    const across = clamp(x, -human.width / 2, human.width / 2);
    const height = clamp(y, -human.torso, human.head);
    const verticalScale = height > 0 && human.head > 0 ? robot.head / human.head : robot.torso / human.torso;
    return add(
      add(
        scale(lateral, (across * robot.width) / human.width + (x - across) * armScale),
        scale(up, height * verticalScale + (y - height) * armScale),
      ),
      scale(front, dot(relative, front) * armScale),
    );
  };

  const arms = source.arms.map(([shoulder, elbow, wrist], side) => {
    const localShoulder = scale(lateral, (side ? -0.5 : 0.5) * robot.width);
    const localElbow = add(localShoulder, scale(unit(sub(elbow, shoulder)), robot.arms[side][0]));
    const localWrist = add(localElbow, scale(unit(sub(wrist, elbow)), robot.arms[side][1]));
    const arm = {
      elbow: mix(localElbow, anatomical(elbow), 0.38),
      wrist: mix(localWrist, anatomical(wrist), 0.68),
    };
    const observation = observations[side];
    if (observation) {
      const { axes } = observation;
      const palmOffset = robot.palm[side].reduce(
        (result, value, i) => add(result, scale(axes[i], value)),
        [0, 0, 0],
      );
      arm.palmOffset = palmOffset;
      arm.sourcePalm = add(wrist, scale(unit(palmOffset), human.arms[side][1] * 0.25));
    }
    return arm;
  });

  const [left, right] = arms;
  const bothPalms = Boolean(left.sourcePalm && right.sourcePalm);
  const wristSeparation = sub(source.arms[0][2], source.arms[1][2]);
  const separation = scale(bothPalms ? sub(left.sourcePalm, right.sourcePalm) : wristSeparation, armScale);
  const palmLength = (length(robot.palm[0]) + length(robot.palm[1])) / 2;
  const strength = near(length(separation), palmLength, palmLength * (bothPalms ? 4 : 2.5));
  let orderAxis,
    minimumGap = 0;
  if (strength > 0) {
    const [a, b] = source.arms.map((arm) => anatomical(arm[2]));
    const midpoint = mix(a, b, 0.5);
    const wristDelta = scale(wristSeparation, 0.5 * armScale);
    left.wrist = mix(left.wrist, add(midpoint, wristDelta), strength);
    right.wrist = mix(right.wrist, sub(midpoint, wristDelta), strength);

    if (bothPalms) {
      const [leftNormal, rightNormal] = observations.map(({ axes }, i) => scale(axes[1], i ? 1 : -1));
      const axis = unit(sub(rightNormal, leftNormal));
      const signed = dot(separation, axis);
      const facing =
        near(dot(leftNormal, rightNormal), -0.86, -0.44) *
        near(-dot(axis, lateral), -0.55, -0.18) *
        near(-signed, 0.004, 0.035) *
        Math.min(...observations.map(({ score }) => clamp(score, 0, 1)));
      if (facing > 0) {
        orderAxis = axis;
        const palmDelta = sub(add(left.wrist, left.palmOffset), add(right.wrist, right.palmOffset));
        const gap = dot(palmDelta, axis);
        const clearance = palmLength * 0.47;
        const displacement = strength * facing * Math.max(0, Math.max(clearance, signed) - gap);
        left.wrist = add(left.wrist, scale(axis, displacement * 0.5));
        right.wrist = sub(right.wrist, scale(axis, displacement * 0.5));
        minimumGap = strength * facing * clearance * 0.75;
      }
    }
  }
  return {
    arms,
    lateral,
    up,
    strength,
    orderAxis,
    minimumGap,
    root: scale(up, -robot.torso),
    head: anatomical(source.head),
    shoulders: [scale(lateral, robot.width / 2), scale(lateral, -robot.width / 2)],
  };
}

export function createUpperBodyMotion(mj, model, data, limits, kinematics, hands) {
  const joint = (name) => {
    const id = mj.mj_name2id(model, mj.mjtObj.mjOBJ_JOINT.value, name);
    if (id < 0) throw new Error(msg.video.missingJoint(name));
    return id * 3;
  };
  const orientation = ['waist_yaw', 'waist_roll', 'waist_pitch'].map((name) => limits(name + '_joint'));
  const waist = joint('waist_pitch_joint'),
    head = joint('head_pitch_joint');
  const arms = ['left', 'right'].map((side, i) => {
    const names = ['shoulder_pitch', 'shoulder_roll', 'shoulder_yaw', 'elbow'].map(
      (name) => `${side}_${name}_joint`,
    );
    return { shoulder: joint(names[1]), elbow: joint(names[3]), bounds: names.map(limits), hand: hands[i] };
  });
  const bounds = [...orientation, ...arms.flatMap(({ bounds, hand }) => [...bounds, ...hand.wrist])];
  const rest = [0.012, 0.018, 0.018, ...arms.flatMap(() => [0, 0, 0.006, 0, 0.008, 0.006, 0.006])];
  function measure() {
    const anchors = data.xanchor,
      positions = data.xpos,
      matrices = data.xmat;
    const shoulders = arms.map(({ shoulder }) => read(anchors, shoulder));
    const root = read(anchors, waist);
    const frame = torsoAxes(shoulders, root);
    const geometry = arms.map(({ hand, elbow }, i) => {
      const palm = hand.geometry(positions, anchors, matrices);
      return { ...palm, elbow: read(anchors, elbow), shoulder: shoulders[i] };
    });
    return { ...frame, root, head: read(anchors, head), arms: geometry, shoulders };
  }
  function relative() {
    const pose = measure();
    const fromCenter = (point) => sub(point, pose.center);
    return {
      ...pose,
      root: fromCenter(pose.root),
      head: fromCenter(pose.head),
      shoulders: pose.shoulders.map(fromCenter),
      arms: pose.arms.map((arm) => ({
        ...arm,
        elbow: fromCenter(arm.elbow),
        wrist: fromCenter(arm.wrist),
        palm: fromCenter(arm.palm),
      })),
    };
  }
  const spacePoints = ({ root, head, shoulders, arms }) =>
    [
      root,
      [0, 0, 0],
      head,
      ...arms.flatMap(({ elbow, wrist, palm }, side) => [shoulders[side], elbow, wrist, palm ?? wrist]),
    ].flat();
  kinematics();
  const nominal = measure();
  const robot = dimensions({
    ...nominal,
    arms: nominal.arms.map(({ shoulder, elbow, wrist }) => [shoulder, elbow, wrist]),
  });
  robot.palm = nominal.arms.map(({ palm, wrist, axes }) => axes.map((axis) => dot(axis, sub(palm, wrist))));
  let source, human;
  function fit(xyz, frame, observations, previous) {
    if (source !== xyz || frame === 0) {
      source = xyz;
      human = calibrate(xyz);
    }
    const target = makeTargets(sourceFrame(xyz, frame * 51), human, robot, observations);
    if (!target) return;
    const features = (pose, goal = false) => {
      const values = [...scale(pose.lateral, 0.86), ...scale(pose.up, 0.96)];
      for (const [side, arm] of pose.arms.entries()) {
        values.push(...scale(arm.elbow, 1.12), ...scale(arm.wrist, 2.35 + target.strength));
        const observation = observations[side];
        if (observation) {
          const weight = 0.09 + 0.33 * observation.score;
          for (const axis of arm.axes) values.push(...scale(axis, weight));
          values.push(...scale(arm.palm, 0.72 + 0.85 * observation.score + 1.5 * target.strength));
        }
      }
      if (target.strength > 0) {
        values.push(...scale(sub(pose.arms[0].wrist, pose.arms[1].wrist), 1.3 * target.strength));
        if (observations.every(Boolean)) {
          values.push(...scale(sub(pose.arms[0].palm, pose.arms[1].palm), 1.45 * target.strength));
        }
        if (target.orderAxis) {
          const delta = sub(pose.arms[0].palm, pose.arms[1].palm);
          values.push(goal ? 0 : 5 * Math.min(0, dot(delta, target.orderAxis) - target.minimumGap));
        }
      }
      return values;
    };
    const desired = {
      ...target,
      arms: target.arms.map((arm, i) => ({
        ...arm,
        axes: observations[i]?.axes,
        palm: arm.palmOffset && add(arm.wrist, arm.palmOffset),
      })),
    };
    const task = {
      bounds,
      target: features(desired, true),
      measure: () => features(relative()),
      damping: 0.022,
      continuity: 0.012,
      rest,
    };
    fitDirections(data, kinematics, [task], previous, frame === 0 ? 11 : 5);
    return desired;
  }
  function compare(target) {
    kinematics();
    const pose = relative();
    return [spacePoints(target ?? pose), spacePoints(pose)];
  }
  return { fit, compare };
}
