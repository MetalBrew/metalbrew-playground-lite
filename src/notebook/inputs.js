import { Vector3, Matrix4, Quaternion } from 'three';
import { defaultTargetSite } from './model.js';
export { createForceInput } from '../teleop/force-input.js';


export function initialTarget(meta, frame) {
    const body = frame.poses;
    const site = defaultTargetSite(meta);
    const b = meta.render_bodies.indexOf(site < 0 ? meta.wrists[-site - 1] : meta.site_bodies[site]);
    const xyz = new Vector3().fromArray(body, b * 7);
    const quat = new Quaternion(body[b * 7 + 4], body[b * 7 + 5], body[b * 7 + 6], body[b * 7 + 3]);
    if (site >= 0) {
      xyz.add(new Vector3().fromArray(meta.site_positions[site]).applyQuaternion(quat));
      const [w, x, y, z] = meta.site_quaternions[site];
      quat.multiply(new Quaternion(x, y, z, w));
    }
    const matrix = new Matrix4().makeRotationFromQuaternion(quat);
    matrix.setPosition(xyz);
    const e = matrix.elements;
    return [[e[0], e[4], e[8], e[12]], [e[1], e[5], e[9], e[13]], [e[2], e[6], e[10], e[14]], [0, 0, 0, 1]];
  }
