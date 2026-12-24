import { Matrix4, Quaternion, Vector3 } from 'three';
const matrix = new Matrix4(),
  inverse = new Matrix4(),
  unit = new Vector3(1, 1, 1);

function placements(runtime) {
  const { data, meta } = runtime;
  const held = Array.from({ length: 5 }, () => meta.wrists.map(() => [false, false]));
  const floor = Array(5).fill(false);
  const contacts = data.contact;
  for (let i = 0; i < data.ncon; i++) {
    const contact = contacts.get(i);
    if (contact.geom1 >= 0 && contact.geom2 >= 0 && contact.dist <= 0.0005)
      for (const [geom, other] of [
        [contact.geom1, contact.geom2],
        [contact.geom2, contact.geom1],
      ]) {
        const index = meta.objects.indexOf(meta.body_geoms[geom]);
        if (index >= 0) {
          for (let side = 0; side < meta.wrists.length; side++)
            for (let finger = 0; finger < 2; finger++)
              held[index][side][finger] ||= meta.finger_masks[other][side][finger];
          if (meta.plate_geoms.includes(geom) && other === meta.floor_geom) floor[index] = true;
        }
      }
    contact.delete();
  }
  contacts.delete();
  const b = meta.board;
  inverse
    .compose(
      new Vector3(...data.xpos.subarray(b * 3, b * 3 + 3)),
      new Quaternion(data.xquat[b * 4 + 1], data.xquat[b * 4 + 2], data.xquat[b * 4 + 3], data.xquat[b * 4]),
      unit,
    )
    .invert();
  return meta.objects.map((body, i) => {
    matrix
      .compose(
        new Vector3(...data.xpos.subarray(body * 3, body * 3 + 3)),
        new Quaternion(
          data.xquat[body * 4 + 1],
          data.xquat[body * 4 + 2],
          data.xquat[body * 4 + 3],
          data.xquat[body * 4],
        ),
        unit,
      )
      .premultiply(inverse);
    const footprint = meta.footprints[i].map((v) => new Vector3(...v).applyMatrix4(matrix));
    const socket = meta.sockets[i];
    const inside = footprint.every((v) =>
      socket.every((a, j) => {
        const z = socket[(j + 1) % socket.length],
          dx = z[0] - a[0],
          dy = z[1] - a[1];
        return dx * (v.y - a[1]) - dy * (v.x - a[0]) >= -0.00017 * Math.hypot(dx, dy);
      }),
    );
    const aligned =
      inside && floor[i] && footprint.every((v) => Math.abs(v.z - meta.targets_pieces[i][2]) <= 0.001275);
    const speed = Math.hypot(...meta.piece_v[i].slice(0, 3).map((j) => data.qvel[j]));
    const spin = Math.hypot(...meta.piece_v[i].slice(3).map((j) => data.qvel[j]));
    const isHeld = held[i].some((fingers) => fingers.every(Boolean));
    const stable = aligned && speed < 0.01 && spin < 0.1 && !isHeld;
    if (!stable) runtime.stable[i] = NaN;
    else if (Number.isNaN(runtime.stable[i])) runtime.stable[i] = data.time;
    if (stable && data.time - runtime.stable[i] >= 0.3) return 'placed';
    if (isHeld) return 'gripped';
    if (aligned) return 'settling';
    if (matrix.elements[10] < 0) return 'flip';
    if (data.xpos[body * 3 + 2] < 0.2) return 'dropped';
    return floor[i] ? 'onTray' : 'outside';
  });
}

export function status(runtime, status) {
  status.pieces = placements(runtime);
}

export function reset(runtime, objectsOnly, initial) {
  if (initial) return;
  const { meta, data } = runtime;
  const layout = meta.layouts[runtime.layout++ % meta.layouts.length];
  data.mocap_pos.set(layout.board.slice(0, 3), meta.board_mocap * 3);
  data.mocap_quat.set(layout.board.slice(3), meta.board_mocap * 4);
  const pieces = layout.pieces.flat();
  meta.object_q.forEach((index, i) => {
    data.qpos[index] = pieces[i];
  });
  meta.object_v.forEach((index) => {
    data.qvel[index] = 0;
  });
  runtime.stable.fill(NaN);
}

export function transfer(source, target) {
  target.layout = source.layout;
  target.stable = source.stable.slice();
}

export function bind(meta, { body, v, geom }, tools, scoped, model) {
  meta.board = body[meta.board];
  meta.piece_v = meta.piece_v.map((row) => row.map((i) => v[i]));
  meta.floor_geom = geom[meta.floor_geom];
  meta.plate_geoms = meta.plate_geoms.map((i) => geom[i]);
  meta.body_geoms = Array.from(model.geom_bodyid);
  meta.finger_masks = Array.from({ length: model.ngeom }, () => meta.wrists.map(() => [false, false]));
  const names = meta.finger_masks;
  tools.forEach((tool, t) => {
    const masks = tool.profile.finger_masks;
    for (const [i, id] of tool.geoms)
      if (masks[i]) {
        masks[i].forEach((pair, side) => {
          names[id][t * 2 + side] = pair;
        });
      }
  });
}
