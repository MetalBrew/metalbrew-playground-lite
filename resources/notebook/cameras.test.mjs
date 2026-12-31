import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraChannels, cameraLayout } from '../../src/workspace/cameras.js';
import { robotSignal } from '../edgeone/sim2real.mjs';

test('The SIM default is a private overhead camera. Explicit layouts override it.', () => {
  const [camera] = cameraLayout({});
  assert.equal(camera.id, 'Top');
  assert.deepEqual(camera.robots, []);
  assert.ok(camera.position[2] > camera.target[2]);
  assert.deepEqual(cameraLayout({ cameras: [] }), []);
  const [copy] = cameraLayout({ cameras: [{ ...camera, robots: ['Cyan', 'Cyan'] }] });
  assert.deepEqual(copy.robots, ['Cyan']);
  copy.position[0]++;
  assert.notDeepEqual(copy.position, camera.position);
  assert.throws(() => cameraLayout({ cameras: [camera, camera] }), /duplicate/);
  for (const changes of [
    { target: camera.position },
    { position: [0, NaN, 0] },
    { fov: 180 },
    { id: 'A/lens' },
  ])
    assert.throws(() => cameraLayout({ cameras: [{ ...camera, ...changes }] }));
});

test('Onboard channels use the two wrists and only the wide-angle head camera', () => {
  const lenses = ['head_right_camera', 'head_left_camera'];
  const channels = cameraChannels([
    ...lenses,
    'head_camera',
    'left/left_wrist_camera',
    'right/right_wrist_camera',
    'scene',
  ]);
  assert.deepEqual(channels, [
    { side: 1, key: 'right_wrist_camera', name: 'right/right_wrist_camera' },
    { side: 0, key: 'left_wrist_camera', name: 'left/left_wrist_camera' },
    { side: 2, key: 'head', name: 'head_camera' },
  ]);
  assert.deepEqual(cameraChannels(lenses), []);
  assert.deepEqual(cameraChannels([]), []);
});

function signaling() {
  const values = new Map();
  const store = {
    get: (key) => values.get(key),
    setJSON: (key, value) => values.set(key, value),
    list: ({ prefix }) => ({
      blobs: [...values.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
    }),
    delete: (key) => values.delete(key),
  };
  async function post(route, body = {}, token, makeCode) {
    const headers = token ? { authorization: 'Bearer ' + token } : {};
    if (route.startsWith('camera-')) headers.origin = 'https://lite.local';
    const request = new Request('https://lite.local/api/sim2real/' + route, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return robotSignal({ request, storeFactory: () => store, env: {}, clientId: 'local', makeCode });
  }
  return { post, store, values };
}

test('Four-digit pairing codes route to the right publisher without a device selector', async () => {
  const { post } = signaling();
  for (const cameraNode of [true, false]) {
    const prefix = cameraNode ? 'camera-' : '';
    const { code, room, device } = await (await post(prefix + 'register')).json();
    assert.match(code, /^\d{4}$/);
    assert.equal((await post('paths', { code: 'A1BC', cameraNode: 'auto' })).status, 400);
    assert.equal((await post('paths', { code, cameraNode: !cameraNode })).status, 410);
    const result = await (
      await post('paths', { cameraNode: 'auto', code, sdp: 'v=0 offer' })
    ).json();
    assert.equal(result.cameraNode, cameraNode);
    assert.equal(result.room, room);
    const { claim, peer } = result;
    const { offer } = await (await post(prefix + 'poll', { room }, device)).json();
    assert.equal(offer.claim, claim);
    assert.equal((await post(prefix + 'answer', { room, claim, sdp: 'v=0 answer' }, device)).status, 200);
    assert.deepEqual(await (await post('result', { room, claim }, peer)).json(), { sdp: 'v=0 answer' });
    assert.equal((await post('paths', { code, cameraNode })).status, 410);
  }
});

test('Simultaneous camera and robot draws cannot overwrite a live code', async () => {
  const { post, store, values } = signaling();
  const published = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const write = store.setJSON;
  store.setJSON = async (key, value) => {
    if (key.startsWith('code/') && key.endsWith('/0101')) {
      published.resolve();
      await resume.promise;
    }
    return write(key, value);
  };
  const gateway = post('register', {}, null, () => '0101');
  await published.promise;
  const draw = ['0101', '0102'];
  const camera = await (await post('camera-register', {}, null, () => draw.shift())).json();
  resume.resolve();
  const robot = await (await gateway).json();
  assert.equal(robot.code, '0101');
  assert.equal(camera.code, '0102');
  assert.notEqual(robot.room, camera.room);
  assert.equal((await post('camera-register', {}, null, () => robot.code)).status, 409);
  assert.equal((await post('register', {}, null, () => camera.code)).status, 409);
  for (const { code, room } of [camera, robot]) {
    const result = await (await post('paths', { cameraNode: 'auto', code, sdp: 'v=0 offer' })).json();
    assert.equal(result.room, room);
  }
  assert.equal(
    [...values.keys()].some((key) => key.startsWith('reserve/')),
    false,
  );
});

test('An active code spans time buckets and is reusable only after expiry', async (t) => {
  const { post } = signaling();
  const now = 1800000000000;
  const clock = t.mock.method(Date, 'now', () => now - 1);
  const register = (route) => post(route, {}, null, () => '5700');
  const original = await (await register('camera-register')).json();
  clock.mock.mockImplementation(() => now + 1);
  assert.equal((await register('register')).status, 409);
  const result = await (await post('paths', { cameraNode: true, code: '5700', sdp: 'v=0 offer' })).json();
  assert.equal(result.room, original.room);
  clock.mock.mockImplementation(() => original.expiry);
  const next = await (await register('register')).json();
  assert.equal(next.code, original.code);
  assert.notEqual(next.room, original.room);
});

test('REAL intrinsics persist per device and lens with one pinhole model', async (t) => {
  const data = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => data.get(key),
      setItem: (key, value) => data.set(key, value),
      removeItem: (key) => data.delete(key),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  const { cameraProfile, onboardIntrinsics } = await import('../../src/sim2real/intrinsics.js');
  const profile = cameraProfile('device-a', 'left');
  const builtin = profile.current;
  const value = { ...builtin, D: Array(8).fill(0) };
  profile.set({ parameters: value });
  assert.deepEqual(onboardIntrinsics('device-a', 'observation.images.left_wrist'), value);
  assert.equal(onboardIntrinsics('device-a', 'external/Top'), undefined);
  assert.equal(cameraProfile('device-a', 'right').custom, false);
  assert.equal(cameraProfile('device-b', 'left').current, builtin);
  const reload = await import('../../src/sim2real/intrinsics.js?reload');
  assert.deepEqual(reload.cameraProfile('device-a', 'left').current, value);
  for (const file of [{ ...value, fisheye: true }, { ...value, D: Array(5).fill(0) }, { left: value }]) {
    assert.throws(() => profile.set(file));
    assert.deepEqual(profile.current, value);
  }
  profile.set();
  assert.equal(data.size, 0);
  assert.equal(profile.current, builtin);
});
