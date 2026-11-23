import { Vector3, Matrix4, Quaternion } from 'three';
export { createForceInput } from '../force-input.js';


export function initialTarget(meta, frame) {
    const body = frame.poses;
    const b = meta.render_bodies.indexOf(meta.site_bodies[meta.sites.right_hand_site]);
    const xyz = new Vector3().fromArray(body, b * 7);
    const quat = new Quaternion(body[b * 7 + 4], body[b * 7 + 5], body[b * 7 + 6], body[b * 7 + 3]);
    const local = new Vector3(...meta.site_positions[meta.sites.right_hand_site]).applyQuaternion(quat).add(xyz);
    const siteRotation = new Quaternion(...meta.site_quaternions[meta.sites.right_hand_site].slice(1), meta.site_quaternions[meta.sites.right_hand_site][0]);
    const matrix = new Matrix4().makeRotationFromQuaternion(quat.multiply(siteRotation)); matrix.setPosition(local);
    const e = matrix.elements;
    return [[e[0], e[4], e[8], e[12]], [e[1], e[5], e[9], e[13]], [e[2], e[6], e[10], e[14]], [0, 0, 0, 1]];
  }
