import { msg } from '../../locales/index.js';
import { Matrix4, Vector3 } from 'three';

function transform(position, rotation, index, matrix) {
  const p = index * 3, r = index * 9;
  return matrix.set(
    rotation[r], rotation[r+1], rotation[r+2], position[p],
    rotation[r+3], rotation[r+4], rotation[r+5], position[p+1],
    rotation[r+6], rotation[r+7], rotation[r+8], position[p+2],
    0, 0, 0, 1,
  );
}

function turn(a, b, c) {
  return (b[0]-a[0]) * (c[1]-a[1]) - (b[1]-a[1]) * (c[0]-a[0]);
}

function convexPolygon(points) {
  points.sort((a, b) => a[0]-b[0] || a[1]-b[1]);
  const hull = [];
  for (const point of points) {
    while (hull.length >= 2 && turn(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
    hull.push(point);
  }
  const lower = hull.length;
  for (let i = points.length - 2; i >= 0; i--) {
    const point = points[i];
    while (hull.length > lower && turn(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
    hull.push(point);
  }
  hull.pop();
  return hull.map(([u, v]) => [u, v]);
}

function projectHand(hand, pose) {
  const local = new Matrix4();
  return hand.pieces.map(({ geom, vertices, projected }) => {
    transform(pose.positions, pose.rotations, geom - hand.first, local).premultiply(pose.toPalm);
    const m = local.elements;
    for (let i = 0; i < projected.length; i++) {
      const x = vertices[3*i], y = vertices[3*i+1], z = vertices[3*i+2];
      projected[i][0] = m[0]*x + m[4]*y + m[8]*z + m[12];
      projected[i][1] = -(m[2]*x + m[6]*y + m[10]*z + m[14]);
    }
    return convexPolygon(projected);
  });
}

function chartBounds(outline) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of outline) for (const [u, v] of polygon) {
    bounds[0] = Math.min(bounds[0], u); bounds[2] = Math.max(bounds[2], u);
    bounds[1] = Math.min(bounds[1], v); bounds[3] = Math.max(bounds[3], v);
  }
  return bounds.map((limit, i) => limit + (i < 2 ? -0.012 : 0.012));
}

export function createHandContacts(mj, model, { geomOwner, geomPart }) {
  const type = mj.mjtObj.mjOBJ_BODY.value;
  const byGeom = new Map();
  const hands = ['left', 'right'].map((side) => {
    const prefix = `A_${side}_${side[0]}_`;
    const wrist = mj.mj_name2id(model, type, prefix + 'wrist');
    const pieces = [];
    for (let geom = 0; geom < model.ngeom; geom++) {
      if (geomOwner[geom] !== 0 || geomPart[geom] === 'body') continue;
      const surface = mj.mj_id2name(model, type, model.geom_bodyid[geom]);
      if (!surface.startsWith(prefix)) continue;
      const mesh = model.geom_dataid[geom], start = 3*model.mesh_vertadr[mesh], count = model.mesh_vertnum[mesh];
      const vertices = model.mesh_vert.slice(start, start + 3*count);
      byGeom.set(geom, { side, surface, region: surface.slice(prefix.length), polygon: pieces.length });
      pieces.push({ geom, vertices, projected: Array.from({ length: count }, () => [0, 0]) });
    }
    if (wrist < 0 || !pieces.length) throw new Error(msg.contact.missing(prefix));
    return { side, wrist, pieces, first: pieces[0].geom, end: pieces.at(-1).geom + 1 };
  });

  const buffer = new mj.DoubleBuffer(6);
  const local = new Vector3(), inward = new Vector3();

  function snapshot(data) {
    const result = {}, poses = {};
    for (const hand of hands) {
      const pose = {
        toPalm: transform(data.xpos, data.xmat, hand.wrist, new Matrix4()).invert(),
        positions: data.geom_xpos.slice(3*hand.first, 3*hand.end),
        rotations: data.geom_xmat.slice(9*hand.first, 9*hand.end),
      };
      hand.home ??= pose;
      poses[hand.side] = pose;
      let outline;
      result[hand.side] = {
        contacts: [],
        get outline() { return outline ??= projectHand(hand, pose); },
        get bounds() { return hand.bounds ??= chartBounds(hand.home === pose ? this.outline : projectHand(hand, hand.home)); },
      };
    }
    function add(geom, sign, contact, wrench) {
      const info = byGeom.get(geom);
      if (!info) return;
      const { side } = info;
      const frame = contact.frame, p = contact.pos;
      const normal = [sign*frame[0], sign*frame[1], sign*frame[2]];
      const f = [0, 1, 2].map(i => sign * (wrench[0]*frame[i] + wrench[1]*frame[3+i] + wrench[2]*frame[6+i]));
      const toPalm = poses[side].toPalm;
      local.fromArray(p).applyMatrix4(toPalm);
      inward.fromArray(normal).transformDirection(toPalm);
      const palmar = (side === 'left' ? 1 : -1) * inward.y;
      result[side].contacts.push({
        surface: info.surface, region: info.region, polygon: info.polygon,
        position: [p[0], p[2], -p[1]], normal: [normal[0], normal[2], -normal[1]],
        force: [f[0], f[2], -f[1]], normalForce: wrench[0], uv: [local.x, -local.z],
        orientation: palmar > 0.5 ? 'palm' : palmar < -0.5 ? 'back' : 'side',
      });
    }
    return { hands: result, add };
  }

  function read(data) {
    const projection = snapshot(data);
    const loads = { hands: projection.hands, contactForce: 0, fingerForce: 0 };
    if (!data.ncon) return loads;
    const list = data.contact;
    try {
      for (let i = 0; i < data.ncon; i++) {
        const contact = list.get(i);
        try {
          const { geom1, geom2 } = contact;
          if (geom1 < 0 || geom2 < 0 || geomOwner[geom1] < 0 || geomOwner[geom2] < 0 || geomOwner[geom1] === geomOwner[geom2]) continue;
          mj.mj_contactForce(model, data, i, buffer);
          const wrench = buffer.GetView(), force = wrench[0];
          if (force <= 0) continue;
          const firstIsA = geomOwner[geom1] === 0;
          projection.add(firstIsA ? geom1 : geom2, firstIsA ? -1 : 1, contact, wrench);
          if (geomPart[geom1] === 'body' || geomPart[geom2] === 'body') continue;
          loads.contactForce += force;
          if (geomPart[geom1] === 'finger' || geomPart[geom2] === 'finger') loads.fingerForce += force;
        } finally { contact.delete(); }
      }
    } finally { list.delete(); }
    return loads;
  }

  return { read, dispose: () => buffer.delete() };
}
