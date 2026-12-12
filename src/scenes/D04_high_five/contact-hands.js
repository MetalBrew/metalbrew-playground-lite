import { msg } from '../../language.js';
import { Matrix4, Vector3 } from 'three';

const fingerNames = { thumb: msg.contact.thumb, index: msg.contact.index, middle: msg.contact.middle, ring: msg.contact.ring, pinky: msg.contact.little };
const palmNames = { wrist: msg.contact.palm, thenar_cover: msg.contact.thenar, hypothenar_cover: msg.contact.hypothenar, midpalm_cover: msg.contact.center, adductor_pollicis_cover: msg.contact.web };

function surfaceLabel(name) {
  if (palmNames[name]) return palmNames[name];
  const [first, second] = name.split('_');
  if (first === 'palm') return fingerNames[second] + msg.contact.pad;
  const digit = fingerNames[first];
  if (name.includes('_palm')) return digit + msg.contact.knuckle;
  if (name.includes('_tip')) return digit + msg.contact.tip;
  if (name.includes('_distal')) return digit + msg.contact.distal;
  if (name.includes('_middle')) return digit + msg.contact.intermediate;
  if (name.includes('_proximal')) return digit + msg.contact.proximal;
  return name;
}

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

export function bindHandContacts(mj, model, { geomOwner, geomPart }) {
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
      byGeom.set(geom, { side, surface, label: surfaceLabel(surface.slice(prefix.length)), polygon: pieces.length });
      pieces.push({ geom, vertices, projected: Array.from({ length: count }, () => [0, 0]) });
    }
    if (wrist < 0 || !pieces.length) throw new Error(msg.contact.missing(prefix));
    return { side, wrist, pieces, first: pieces[0].geom, end: pieces.at(-1).geom + 1 };
  });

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
      const local = new Vector3().fromArray(p).applyMatrix4(toPalm);
      const inward = new Vector3().fromArray(normal).transformDirection(toPalm);
      const palmar = (side === 'left' ? 1 : -1) * inward.y;
      result[side].contacts.push({
        surface: info.surface, label: info.label, polygon: info.polygon,
        position: [p[0], p[2], -p[1]], normal: [normal[0], normal[2], -normal[1]],
        force: [f[0], f[2], -f[1]], normalForce: wrench[0], uv: [local.x, -local.z],
        orientation: palmar > 0.5 ? 'palm' : palmar < -0.5 ? 'back' : 'side',
      });
    }
    return { hands: result, add };
  }
  return { snapshot };
}
