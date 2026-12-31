const d = deviceBridge.resolve();
const { action, side, zh } = args;
const t = (cn, en) => (zh ? cn : en);
if (!['left', 'right'].includes(side)) throw Error('Select an arm');
const real = d.environment === 'real';
const info = real ? d.deviceInfo() : d.meta;
if (action === 'guide' || action === 'hold') {
  const joints = d.meta.groups[side + '_arm'].map((i) => d.meta.joints[i]);
  const available = real ? info.registered_joints : info.joints;
  if (!joints.length || !joints.every((name) => available.includes(name)))
    throw Error(t('手臂关节不可用', 'Arm joints unavailable'));
  const config =
    action === 'guide'
      ? { kp: 0, kd: 0.1, mode: 'q', compensation_source: 'feedback' }
      : { reset: true, target: 'measured' };
  await d.jointConfig({ joints, ...config, transition: 0.5 });
  return;
}

if (!['release', 'clamp'].includes(action)) throw Error('Unknown gripper action');
if (real ? !info.grippers.includes(side) : info.end_effector !== 'gripper')
  throw Error(t('所选手臂没有夹爪', 'No gripper on the selected arm'));
const closing = action === 'clamp';
const finger = side === 'left' ? 0 : 1;
const halfOpen = 1.1681114010425924;
const target = closing ? 2.5290127834954 : halfOpen;
const dt = 0.01;
const { id } = await d.start(dt, true, 'gripper', [], false);
let completed = false;
try {
  const command = d.jawTargets()[finger];
  const drive = d.jawSample(side).drive;
  const origin = command === target || !Number.isFinite(drive) ? command : drive;
  if (!Number.isFinite(origin)) throw Error(t('缺少夹爪目标', 'Missing jaw target'));
  const steps = Math.max(1, Math.ceil(Math.abs(target - origin) / (2 * dt)));
  for (let i = 1; i <= steps; i++) {
    const u = i / steps;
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
