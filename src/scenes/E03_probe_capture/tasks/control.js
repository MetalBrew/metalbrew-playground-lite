// Each action uses only the selected arm or gripper, leaving the other targets in RUN.
const d = deviceBridge.resolve();
const { action, side, zh } = args;
const t = (cn, en) => (zh ? cn : en);
if (!['left', 'right'].includes(side)) throw Error('Select an arm');
const real = d.environment === 'real';
const info = real ? d.deviceInfo() : d.meta;
if (action === 'guide' || action === 'hold') {
  const joints = d.meta.groups[side + '_arm'].map((i) => d.meta.joints[i]);
  const available = info.registered_joints ?? info.joints;
  if (!joints.length || !joints.every((name) => available.includes(name)))
    throw Error(t('手臂关节不可用', 'Arm joints unavailable'));
  const config =
    action === 'guide'
      ? { kp: 0, mode: 'q', compensation_source: 'feedback' }
      : { reset: true, target: 'measured' };
  await d.jointConfig({ joints, ...config, transition: 0.4 });
  return;
}

if (!['release', 'clamp'].includes(action)) throw Error('Unknown gripper action');
if (real ? !info.grippers.includes(side) : info.end_effector !== 'gripper')
  throw Error(t('所选手臂没有夹爪', 'No gripper on the selected arm'));
const closing = action === 'clamp';
const finger = side === 'left' ? 0 : 1;
// Fixed probe stops in drive radians, from SDK jaw_angle(0.015) and jaw_angle(0.018).
const target = closing ? 1.988116045 : 1.901821095;
const dt = 0.01;
const { id } = await d.start(dt, true, 'gripper', [], false);
let completed = false;
try {
  const origin = d.jawTargets()[finger];
  if (!Number.isFinite(origin)) throw Error(t('缺少夹爪目标', 'Missing jaw target'));
  // Long approaches to release only, from SDK jaw_angle(0.024).
  const rate = !closing && origin < 1.744950223 ? 0.85 : 0.13;
  const steps = Math.ceil(Math.max(0.3, (1.5 * Math.abs(target - origin)) / rate) / dt);
  for (let i = 1; i <= steps + 35; i++) {
    const u = Math.min(1, i / steps);
    d.hand(finger, [origin + (target - origin) * u * u * (3 - 2 * u)]);
    d.sendTools();
    await d.cycle(false);
  }
  completed = true;
} finally {
  await d.stop(id, completed);
}
const measured = d.jawSample(side).width_m;
return { mm: Number.isFinite(measured) ? (measured * 1000).toFixed(1) : null };
