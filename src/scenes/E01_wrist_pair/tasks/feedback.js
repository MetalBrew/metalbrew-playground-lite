const d = deviceBridge.resolve();
const config = await d.jointConfig();
return ['left', 'right'].map((side) => {
  const joints = d.meta.groups[side + '_arm'].map((index) => d.meta.joints[index]);
  return {
    side,
    width: d.jawSample(side).width_m,
    guided: joints.length > 0 && joints.every((name) => config?.[name]?.kp === 0),
  };
});
