import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import loadMujoco from '@mujoco/mujoco';
import { bindModel, resolveReferences } from '../../src/simulation/references.js';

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

test('a new object ahead of the robot shifts addresses without moving references or collision masks', () => {
  const folder = 'A08_shipping_label/';
  const meta = JSON.parse(read(folder + 'runtime/physics.json'));
  const xml = read(folder + 'models/world.xml')
    .replace(/<include file="([^"]+)" \/>/g, (_, file) => {
      const [path, body] = file.split('#');
      const source = read(
        path.startsWith('/assets/models/')
          ? path.replace('/assets/models/', '../notebook/templates/')
          : folder + 'models/' + path,
      );
      if (!body) return source.replace(/<\/?mujocoinclude>/g, '');
      const start = source.indexOf('<body name="' + body + '"');
      assert.ok(start >= 0, file);
      const indent = source.slice(source.lastIndexOf('\n', start), start);
      return source.slice(start, source.indexOf(indent + '</body>', start)) + '</body>';
    })
    .replace('<actuator>', '<actuator><motor name="extra-motor" joint="objects/scissor-hinge"/>')
    .replace(
      '<worldbody>',
      '<worldbody><body name="extra"><freejoint/><geom name="ball" size=".01" mass=".1"/></body>',
    );
  const model = load('model.xml', new TextEncoder().encode(xml));
  try {
    const old = structuredClone(meta);
    bindModel(mj, model, meta);
    const { shipping } = meta;
    assert.equal(mj.mj_id2name(model, 1, shipping.scissors), 'objects/scissors');
    assert.equal(mj.mj_id2name(model, 5, shipping.paperSupport[0]), 'objects/tabletop');
    assert.equal(mj.mj_id2name(model, 17, shipping.scissorSeats[0]), 'scissor-seat-left');
    assert.equal(shipping.hinge, model.jnt_qposadr[mj.mj_name2id(model, 3, 'objects/scissor-hinge')]);
    assert.deepEqual(
      meta.hand_a,
      old.hand_a.map((row) => row.map((i) => i + 1)),
    );
    assert.equal(meta.initial.qpos.length, model.nq);
    assert.deepEqual(
      meta.controlled_q,
      old.controlled_q.map((i) => i + 7),
    );
    assert.equal(meta.collision_masks.geom_contype.length, model.ngeom);
    assert.equal(meta.render_bodies[shipping.scissors], old.layout.bodies.indexOf('objects/scissors'));
    assert.throws(() => resolveReferences(mj, model, { $mj: 'geom', name: 'missing-pad' }), /missing-pad/);
  } finally {
    model.delete();
  }
});

test('all LV1 applications use the same tool frames and on-board cameras, including the lift', () => {
  const frames = new Map();
  const paths = readdirSync(root, { recursive: true }).filter(
    (path) => path.endsWith('/physics.mjb') && !path.startsWith('D'),
  );
  paths.unshift('../../public/notebook/physics.mjb');
  for (const path of paths) {
    const model = load('model.mjb', readFileSync(new URL(path, root)));
    try {
      const hand = path.includes('/hand/');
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
      }
      for (const side of ['left', 'right']) {
        compare(side + '_tcp', 6, model.site_bodyid, model.site_pos, model.site_quat);
        for (const camera of [
          'head_' + side + '_camera',
          (hand ? '' : side + '/') + side + '_wrist_camera',
        ]) {
          compare(camera, 7, model.cam_bodyid, model.cam_pos, model.cam_quat, model.cam_fovy);
        }
      }
    } finally {
      model.delete();
    }
  }
});
