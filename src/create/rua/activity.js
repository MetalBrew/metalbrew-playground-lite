const actions = {
  wake: ['message', '唤醒队友', 'Wake teammate'],
  sleep: ['time', '休眠等待唤醒', 'Sleep until woken'],
  peers: ['robot', '查看协作机器人', 'Find teammates'],
  broadcast: ['message', '发布公共留言', 'Post to board'],
  send: ['message', '发送私信', 'Send direct message'],
  history: ['read', '查看协作记录', 'Read team messages'],
  wait_for: ['time', '等待队友回复', 'Wait for a reply'],
  watch_joints: ['robot', '监测关节', 'Watch joints'],
  watch_hand: ['hand', '监测手指与抓持', 'Watch hand'],
  hand_pose: ['hand', '生成手形', 'Shape fingers'],
  hand_geometry: ['target', '预演指尖位置', 'Preview fingertips'],
  watch_grip: ['hand', '监测抓持', 'Watch grip'],
  track: ['target', '跟踪目标', 'Track target'],
  monitor: ['read', '读取实时反馈', 'Read live feedback'],
  launch: ['move', '异步执行动作', 'Start async action'],
  join: ['time', '等待动作结果', 'Await motion result'],
  interrupt: ['move', '中断当前动作', 'Interrupt current action'],
  state: ['robot', '读取机器人状态', 'Read robot state'],
  measure_pose: ['target', '检查全身姿态', 'Inspect body pose'],
  gaze: ['camera', '转头看手', 'Aim head camera'],
  keyframes: ['move', '关节关键帧', 'Joint keyframes'],
  record: ['camera', '开始动作录制', 'Record motion'],
  stop_recording: ['camera', '结束动作录制', 'Stop recording'],
  recording: ['read', '检查录制状态', 'Check recording'],
  review: ['camera', '回看动作', 'Review motion'],
  write_chain: ['move', '腰臂联动', 'Move waist and arm'],
  onboard: ['camera', '读取本体相机', 'Read onboard camera'],
  external_cameras: ['camera', '查看环境相机', 'List external cameras'],
  external: ['camera', '读取环境相机', 'Read external camera'],
  look: ['camera', '观察环境', 'Observe surroundings'],
  camera: ['camera', '拍摄图像', 'Capture frame'],
  image: ['camera', '读取彩色图像', 'Read color image'],
  depth: ['camera', '读取深度图', 'Read depth map'],
  display: ['camera', '显示图像', 'Display image'],
  to_world: ['target', '计算空间坐标', 'Calculate 3D coordinates'],
  source_pixel: ['target', '换算原图坐标', 'Map to source pixels'],
  to_pixel: ['target', '计算像素坐标', 'Calculate pixel coordinates'],
  tags: ['scan', '识别视觉标签', 'Detect visual tags'],
  find: ['scan', '查找目标表面', 'Find target surface'],
  measure: ['target', '测量目标位置和尺寸', 'Measure position and size'],
  models: ['read', '查看可用模型', 'List available models'],
  model: ['read', '读取模型', 'Read model'],
  pose: ['target', '拟合目标位姿', 'Fit object pose'],
  outline: ['scan', '投影模型轮廓', 'Project model outline'],
  segment: ['scan', '分割图像', 'Segment image'],
  triangulate: ['target', '多视角三角测量', 'Triangulate across views'],
  match: ['scan', '匹配图像特征', 'Match image features'],
  locate: ['target', '计算目标位姿', 'Estimate object pose'],
  remember: ['read', '记录目标', 'Remember object'],
  home: ['robot', '返回初始姿态', 'Return to home pose'],
  hand: ['hand', '读取手指角度、力矩和指尖位置', 'Read finger angles, efforts and tips'],
  hands: ['hand', '调整灵巧手姿态', 'Set hand poses'],
  lift: ['move', '调整升降高度', 'Set lift height'],
  write: ['robot', '调整关节', 'Set joint angles'],
  wait: ['time', '等待', 'Wait'],
};

const cameras = {
  head: ['头部广角', 'Wide-angle head camera'],
  left: ['左腕相机', 'Left wrist camera'],
  right: ['右腕相机', 'Right wrist camera'],
  all: ['全部相机', 'All cameras'],
};
const aliases = {
  head_camera: 'head',
  left_wrist_camera: 'left',
  right_wrist_camera: 'right',
};
const round = (n) => +n.toFixed(2);

function movement({ by, xyz, angle, yaw, pitch, roll }, en) {
  if (Number.isFinite(angle)) return round(angle) + '°';
  const vector = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  if (vector(xyz) && (!by || vector(by))) {
    return 'XYZ · ' + xyz.map((n, i) => round((n + (by?.[i] ?? 0)) * 100)).join(', ') + ' cm';
  }
  if (vector(by) && !xyz) {
    if (by.filter(Boolean).length === 1) {
      const i = by.findIndex(Boolean);
      const directions = en
        ? ['Forward ', 'Back ', 'Left ', 'Right ', 'Up ', 'Down ']
        : ['前移 ', '后移 ', '左移 ', '右移 ', '抬升 ', '下降 '];
      return directions[2 * i + (by[i] < 0)] + round(Math.abs(by[i]) * 100) + ' cm';
    }
    return 'ΔXYZ · ' + by.map((n) => round(n * 100)).join(', ') + ' cm';
  }
  return [yaw, pitch, roll]
    .map((n, i) =>
      Number.isFinite(n)
        ? (en ? ['Yaw ', 'Pitch ', 'Roll '] : ['偏航 ', '俯仰 ', '滚转 '])[i] + round(n) + '°'
        : '',
    )
    .filter(Boolean)
    .join(' · ');
}

function jaw(opening, en, hand) {
  const open = opening === 'open',
    close = opening === 'close' || opening === 0;
  return en
    ? [open ? 'Open' : close ? 'Close' : 'Adjust', hand, 'gripper'].filter(Boolean).join(' ')
    : (open ? '张开' : close ? '闭合' : '调整') + hand + '夹爪';
}

export function describeAction({ method, args = {} }, locale) {
  const en = locale === 'en';
  const { side = 'right', opening, dry_run: preview, count, seconds } = args;
  if (['goto', 'arc', 'gripper'].includes(method) && !['left', 'right'].includes(side)) return;
  const left = args.left != null || side === 'left';
  const hand = en ? (left ? 'left' : 'right') : left ? '左' : '右';
  if (method === 'goto' || method === 'arc') {
    if (args.left != null && args.right != null)
      return [
        en ? (preview ? 'Preview both arms' : 'Move both arms') : preview ? '预演双臂运动' : '双臂同步运动',
        'move',
        '',
      ];
    const arc = method === 'arc';
    const name = en
      ? (preview ? 'Preview ' + hand + ' arm motion' : 'Move ' + hand + ' arm') + (arc ? ' in an arc' : '')
      : (preview ? '预演' : '') + (arc ? '沿圆弧移动' : '移动') + hand + '臂';
    const grip = args.grip == null ? args.hand : jaw(args.grip, en, '');
    return [name, arc ? 'rotation' : 'move', [movement(args, en), grip].filter(Boolean).join(' · ')];
  }
  if (method === 'gripper') {
    const hint = opening !== 0 && Number.isFinite(opening) ? round(opening * 1000) + ' mm' : '';
    return [jaw(opening, en, hand), 'hand', hint];
  }
  if (!Object.hasOwn(actions, method)) return;
  const [icon, zh, english] = actions[method];
  let hint = args.peer || args.name || args.model || args.action || args.id;
  if (method === 'broadcast') hint = args.text;
  if (['hand', 'hand_geometry', 'watch_hand', 'watch_grip'].includes(method)) hint = hand;
  if (method === 'hand_pose') hint = [hand, args.name].filter(Boolean).join(' ');
  if (method === 'hands')
    hint =
      count != null
        ? count + (en ? ' frames' : ' 帧')
        : [
            args.left && (en ? 'left ' : '左手 ') + args.left,
            args.right && (en ? 'right ' : '右手 ') + args.right,
          ]
            .filter(Boolean)
            .join(' · ');
  const cam =
    args.cam ?? (['look', 'camera', 'image', 'depth', 'tags', 'to_pixel'].includes(method) ? 'head' : null);
  if (cam && !hint) {
    const key = String(cam).split('/').at(-1);
    hint = cameras[aliases[key] || key]?.[+en] || key;
  }
  if (method === 'wait' && Number.isFinite(seconds)) hint = seconds + (en ? ' s' : ' 秒');
  if (method === 'write' && count != null)
    hint = count + (en ? (count === 1 ? ' joint' : ' joints') : ' 个关节');
  return [en ? english : zh, icon, hint];
}

const motionMethods = new Set([
  'goto',
  'arc',
  'write',
  'write_chain',
  'keyframes',
  'gaze',
  'gripper',
  'hands',
  'lift',
  'home',
  'launch',
  'interrupt',
]);

export function drivesRobot({ method, args }) {
  return motionMethods.has(method) && !args?.dry_run;
}

export function recordActivity(call, event) {
  const steps = (call.steps ??= []);
  if (!event.done) steps.push(event);
  else if (steps.length) {
    const step = steps.at(-1);
    if (!step.motion || event.failed) Object.assign(step, event);
    else step.done = true;
  }
}

export function completeMotion(step, { motion, error, result }) {
  step.motion = motion;
  step.outcome = result;
  if (motion !== 'completed' || result?.ok === false) {
    step.failed = true;
    step.error = error || result?.why || motion;
  }
}

export function finishActivity(call) {
  const last = call.steps?.at(-1);
  if (!last || !call.failed || last.failed) return;
  if (!last.done) last.failed = true;
  else call.steps.push({ method: 'python', failed: true });
}

function joinsBatch(row, call, step) {
  if (!row) return false;
  const first = row.entries[0];
  if (step.concurrent && first.step.method === 'launch') return true;
  if (first.call !== call) return false;
  if (first.step.args?.dry_run && step.args?.dry_run) return true;
  return (
    step.sourceEnd != null &&
    first.step.sourceEnd === step.sourceEnd &&
    first.step.method === step.method &&
    !!first.step.args?.dry_run === !!step.args?.dry_run &&
    first.step.args?.opening === step.args?.opening &&
    !!first.step.args?.left === !!step.args?.left &&
    !!first.step.args?.right === !!step.args?.right &&
    first.step.args?.side === step.args?.side &&
    first.step.args?.cam === step.args?.cam
  );
}

const waits = new Set(['sleep', 'wait_for', 'wait']);

export function activityFlow(render) {
  const totals = { count: 0, failed: 0 };
  const pending = new Map();
  let last, active;
  return (call) => {
    active = call;
    let cursor = 0,
      draft;
    return () => {
      const steps = call.steps?.length ? call.steps : call.result ? [call] : [];
      for (; cursor < steps.length; cursor++) {
        const step = steps[cursor];
        if (joinsBatch(last, call, step)) {
          draft?.remove();
        } else {
          last = draft ?? render();
        }
        draft = undefined;
        const entry = { step, call };
        last.entries.push(entry);
        last.robot ||= drivesRobot(step);
        if (!pending.has(last)) pending.set(last, new Set());
        pending.get(last).add(entry);
      }
      let state;
      for (const [row, entries] of pending) {
        row.waiting = true;
        for (const entry of entries) {
          const { step, call } = entry;
          if ((!step.done && !call.result) || step.motion === 'running') {
            if (!waits.has(step.method)) row.waiting = false;
            continue;
          }
          entries.delete(entry);
          totals.count++;
          row.count++;
          if (step.failed) {
            totals.failed++;
            row.failed++;
          }
        }
        row.paint();
        if (!entries.size) pending.delete(row);
        else if (!row.waiting) state = 'executing';
        else state ??= 'waiting';
      }
      const offset = steps.length ? (steps.at(-1).sourceEnd ?? call.code?.length) : 0;
      const source = !call.result && call.code?.slice(offset).trim();
      if (source) {
        draft ??= render();
        draft.paint(source, call);
      } else if (draft) {
        draft.remove();
        draft = undefined;
      }
      return { ...totals, state: state ?? (active.result ? 'thinking' : 'executing') };
    };
  };
}
