import defaults from './real-camera.json' with { type: 'json' };

const key = 'metalbrew.realCameraIntrinsics.v1';

const channels = ['head', 'left', 'right'];
const onboard = {
  'observation.images.global': 'head',
  'observation.images.left_wrist': 'left',
  'observation.images.right_wrist': 'right',
};

function parseIntrinsics(file) {
  const { K, D, size, fisheye } = file?.parameters ?? file ?? {};
  const vector = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
  if (
    fisheye !== false ||
    !vector(size, 2) ||
    !size.every((n) => Number.isSafeInteger(n) && n > 0) ||
    !Array.isArray(K) ||
    K.length !== 3 ||
    !K.every((row) => vector(row, 3)) ||
    K[0][1] !== 0 ||
    K[1][0] !== 0 ||
    K[2][0] !== 0 ||
    K[2][1] !== 0 ||
    K[2][2] !== 1 ||
    !K.slice(0, 2).every((row, i) => row[i] > 0 && row[2] >= 0 && row[2] < size[i]) ||
    !vector(D, 8)
  )
    throw Error('Invalid pinhole calibration');
  const [k1, k2, , , k3, k4, k5, k6] = D;
  const focal = (K[0][0] + K[1][1]) / 2;
  const r2 = K.slice(0, 2).reduce(
    (sum, row, i) => sum + (Math.max(row[2], size[i] - row[2]) / focal) ** 2,
    0,
  );
  let previous = -1;
  for (let i = 0; i <= 128; i++) {
    const r = (r2 * i) / 128;
    const denominator = 1 + r * (k4 + r * (k5 + r * k6));
    const ratio = (1 + r * (k1 + r * (k2 + r * k3))) / denominator;
    const radius = Math.sqrt(r) * ratio;
    if (!(denominator > 0 && radius > previous && Number.isFinite(radius))) throw Error('Invalid radial map');
    previous = radius;
  }
  return { K, D, size, fisheye };
}

const builtin = Object.fromEntries(channels.map((side) => [side, parseIntrinsics(defaults[side])]));
const profiles = new Map();

// Use the gateway ID, independent of the generated workspace label.
export function cameraProfile(deviceId, side) {
  if (!channels.includes(side)) throw Error('Unknown camera');
  const storageKey = key + '.' + deviceId + '.' + side;
  if (profiles.has(storageKey)) return profiles.get(storageKey);
  let custom;
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) custom = parseIntrinsics(JSON.parse(saved));
  } catch {
    // A missing or unreadable override leaves the bundled calibration active.
  }
  const profile = {
    get current() {
      return custom ?? builtin[side];
    },
    get custom() {
      return !!custom;
    },
    set(file) {
      if (!deviceId) throw Error('Missing device ID');
      const value = file === undefined ? undefined : parseIntrinsics(file);
      if (value) localStorage.setItem(storageKey, JSON.stringify(value));
      else localStorage.removeItem(storageKey);
      custom = value;
    },
  };
  profiles.set(storageKey, profile);
  return profile;
}

export function onboardIntrinsics(deviceId, name) {
  return Object.hasOwn(onboard, name) ? cameraProfile(deviceId, onboard[name]).current : undefined;
}

export function scaledIntrinsics(profile, width, height) {
  const { K, size } = profile;
  const scale = width / size[0];
  if (width * size[1] !== height * size[0]) throw Error('REAL camera aspect ratio differs from calibration');
  return {
    fx: K[0][0] * scale,
    fy: K[1][1] * scale,
    focal: ((K[0][0] + K[1][1]) / 2) * scale,
    principal: K.slice(0, 2).map((row) => (row[2] + 0.5) * scale - 0.5),
  };
}
