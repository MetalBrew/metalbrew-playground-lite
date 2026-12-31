const d = deviceBridge.resolve();
const { side, batch, index, zh } = args ?? {};
if (!['left', 'right'].includes(side)) throw Error('Open the recorder panel to select an arm');
const t = (cn, en) => (zh ? cn : en);
const real = d.environment === 'real';
const info = real ? d.deviceInfo() : d.meta;
const names = info.joints;
const json = (value) => JSON.stringify(value, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v), 2);
const now = () => new Date().toISOString();

const cameras = d.cameraInfo;
const keys = Object.keys(cameras);
if (!keys.length) throw Error(t('没有在线相机', 'No cameras online'));
if (batch && batch.serial !== d.serial)
  throw Error(t('设备已更换，请新建一组', 'Device changed. Start a new group.'));
let root = batch?.root;
if (!root) {
  const start = now();
  root = [
    'recordings',
    d.environment,
    start.replace(/[:.]/g, '-') + '-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(16),
  ].join('/');
  workspace.write(
    root + '/session.json',
    json({
      start,
      backend: d.environment,
      robot: d.id,
      model: info.model ?? info.robot,
      joint_names: names,
      cameras,
      joint_columns: ['position_rad', 'velocity_rad_s', 'torque_Nm'],
      sync: 'State samples bracket the photo requests. Exposure times are not synchronized.',
    }),
  );
}

const note = args.note?.trim() ?? '';
const prefix = root + '/' + String(index).padStart(4, '0');
function sample() {
  const state = real
    ? d.deviceSnapshot()
    : {
        t: d.sampleTime,
        joints: names.map((name) => d.joint(name)),
        grippers:
          d.meta.end_effector === 'gripper'
            ? { left: d.jawSample('left'), right: d.jawSample('right') }
            : undefined,
        hands:
          d.meta.end_effector === 'wuji_hand2'
            ? { left: d.handSample('left'), right: d.handSample('right') }
            : undefined,
        lift: d.meta.lift ? d.liftStatus() : undefined,
      };
  return { ...state, read_at: now() };
}
async function photo(key) {
  const start = now();
  const name = real
    ? 'observation.images.' + (key === 'head' ? 'global' : key + '_wrist')
    : Object.keys(d.meta.cameras).find(
        (n) => n.split('/').at(-1) === (key === 'head' ? 'head_camera' : key + '_wrist_camera'),
      );
  try {
    // The gateway may return its cached frame. Request its successor after the mark.
    let frame;
    if (real) {
      const first = await d.cameraFrame(name, null, 2);
      if (!Number.isInteger(first?.sequence)) throw Error(t('相机超时', 'Camera timeout'));
      frame = await d.cameraFrame(name, first.sequence, 2);
      if (!Number.isInteger(frame?.sequence) || frame.sequence <= first.sequence)
        throw Error(t('未获得新照片', 'No fresh JPEG'));
    } else {
      frame = { jpeg: await d.cameraJpeg(name, 45), optics: d.meta.cameras[name] };
    }
    const { jpeg, ...meta } = frame;
    if (jpeg?.[0] !== 255 || jpeg[1] !== 216 || jpeg.at(-2) !== 255 || jpeg.at(-1) !== 217)
      throw Error(t('照片缺失或不完整', 'Missing or incomplete JPEG'));
    const file = prefix + '-' + key + '.jpg';
    workspace.write(file, jpeg);
    return [key, { name, file, start, end: now(), ...meta }];
  } catch (error) {
    return [key, { name, start, end: now(), error: error.message }];
  }
}

const before = sample();
const images = Object.fromEntries(await Promise.all(keys.map(photo)));
const after = sample();
const primary = [side, ...keys].find((key) => images[key]?.file);
if (!primary) throw Error(images[keys[0]].error);
const missing = keys.filter((key) => !images[key].file);
const missingJoints = names.filter((_, i) =>
  [before, after].some((state) => !Number.isFinite(state.joints[i]?.[0])),
);
const path = prefix + '.json';
workspace.write(
  path,
  json({
    index,
    note,
    side,
    robot: d.id,
    backend: d.environment,
    joint_names: names,
    missing_joints: missingJoints,
    before,
    after,
    images,
  }),
);
return {
  batch: { root, serial: d.serial },
  path,
  note,
  photo: images[primary].file,
  primary,
  missing,
  missingJoints,
};
