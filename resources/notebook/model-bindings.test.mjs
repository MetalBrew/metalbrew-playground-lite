import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import loadMujoco from '@mujoco/mujoco';
import { bindModel, bindWorld, resolveReferences } from '../../src/simulation/references.js';
import { cameraOptics } from '../../src/simulation/wrist-camera-mounts.js';

const root = new URL('../../src/scenes/', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const mj = await loadMujoco();

function load(path, data) {
  const vfs = new mj.MjVFS();
  try {
    vfs.addBuffer(path, data);
    return path.endsWith('.xml') ? mj.MjModel.mj_loadXML(path, vfs) : mj.MjModel.mj_loadModel(path, vfs);
  } finally {
    vfs.delete();
  }
}

test('published bindings resolve for each tool without changing controller indices or collision masks', () => {
  for (const path of readdirSync(root, { recursive: true }).filter((file) =>
    file.endsWith('/physics.json'),
  )) {
    const meta = JSON.parse(read(path));
    if (!meta.layout) continue;
    const model = load('model.mjb', readFileSync(new URL(path.replace('.json', '.mjb'), root)));
    try {
      const { layout, bindings, ...original } = structuredClone(meta);
      bindModel(mj, model, meta);
      for (const key of Object.keys(original)) assert.deepEqual(meta[key], original[key], path + ' ' + key);
      assert.deepEqual(
        meta.render_bodies,
        layout.bodies.map((_, i) => i),
      );
      for (const key of Object.keys(bindings ?? {})) assert.ok(meta[key], path);
    } finally {
      model.delete();
    }
  }
});

test('environment references follow inserted objects without any robot present', () => {
  const folder = 'A08_shipping_label/';
  const meta = JSON.parse(read(folder + 'runtime/physics.json'));
  const xml = read(folder + 'models/world.xml')
    .replace(/<include file="([^"]+)" \/>/g, (_, file) =>
      read(folder + 'models/' + file).replace(/<\/?mujocoinclude>/g, ''),
    )
    .replace(
      '<worldbody>',
      '<worldbody><body name="extra"><freejoint/><geom name="ball" size=".01" mass=".1"/></body>',
    );
  const model = load('model.xml', new TextEncoder().encode(xml));
  try {
    const world = bindWorld(mj, model, { meta }, [], {
      bind({ bindings }) {
        Object.assign(bindings.shipping, { fingers: [], scissorPads: [], scissorSeats: [] });
      },
    });
    const { shipping } = world;
    assert.equal(mj.mj_id2name(model, 1, shipping.scissors), 'objects/scissors');
    assert.equal(mj.mj_id2name(model, 5, shipping.paperSupport[0]), 'objects/tabletop');
    assert.equal(shipping.hinge, model.jnt_qposadr[mj.mj_name2id(model, 3, 'objects/scissor-hinge')]);
    assert.equal(world.initial.qpos.length, model.nq);
    assert.equal(world.visualBodies[meta.layout.bodies.indexOf('objects/scissors')], shipping.scissors);
    assert.ok(world.collision_meta.robot.every((value) => !value));
    assert.throws(() => resolveReferences(mj, model, { $mj: 'geom', name: 'missing-pad' }), /missing-pad/);
  } finally {
    model.delete();
  }
});

test('all LV1 applications share tool and camera mounts and consistent optics per projection', () => {
  const frames = new Map();
  const headOptics = new Map();
  const paths = readdirSync(root, { recursive: true }).filter(
    (path) => path.endsWith('/physics.mjb') && !path.startsWith('D'),
  );
  paths.unshift('../../public/notebook/physics.mjb');
  for (const path of paths) {
    const model = load('model.mjb', readFileSync(new URL(path, root)));
    try {
      const hand = mj.mj_name2id(model, 1, 'left/l_wrist') >= 0;
      function compare(name, type, body, pos, quat, extra = []) {
        const id = mj.mj_name2id(model, type, name);
        assert.ok(id >= 0, path + ' missing ' + name);
        const key = (hand ? 'hand:' : 'gripper:') + name;
        const frame = [
          mj.mj_id2name(model, 1, body[id]),
          ...pos.slice(id * 3, id * 3 + 3),
          ...quat.slice(id * 4, id * 4 + 4),
          ...extra.slice(id, id + 1),
        ];
        if (!frames.has(key)) frames.set(key, frame);
        assert.deepEqual(frame, frames.get(key), path + ' ' + key);
        return id;
      }
      const head = compare('head_camera', 7, model.cam_bodyid, model.cam_pos, model.cam_quat);
      const projection = model.cam_projection[head];
      const optics = cameraOptics(model, head);
      if (!headOptics.has(projection)) headOptics.set(projection, optics);
      assert.deepEqual(optics, headOptics.get(projection), path + ' head camera optics');
      for (const side of ['left', 'right']) {
        compare(side + '_tcp', 6, model.site_bodyid, model.site_pos, model.site_quat);
        compare(`${side}/${side}_wrist_camera`, 7, model.cam_bodyid, model.cam_pos, model.cam_quat, model.cam_fovy);
      }
    } finally {
      model.delete();
    }
  }
});
