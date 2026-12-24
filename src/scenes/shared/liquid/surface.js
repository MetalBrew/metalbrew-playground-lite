import { Vector3 } from 'three';

export function radiusAt(profile, z) {
  for (let i = 1; i < profile.length; i++) {
    const [r, h] = profile[i];
    if (z > h) continue;
    const [r0, h0] = profile[i - 1];
    return r0 + (r - r0) * Math.max(0, (z - h0) / (h - h0));
  }
  return profile.at(-1)[0];
}

export function sectionVolume(profile, until) {
  let total = 0;
  for (let i = 1; i < profile.length; i++) {
    const [r0, z0] = profile[i - 1];
    if (until <= z0) break;
    const [r, z] = profile[i];
    const end = Math.min(z, until);
    const r1 = r0 + (r - r0) * ((end - z0) / (z - z0));
    total += (Math.PI / 3) * (end - z0) * (r0 * r0 + r0 * r1 + r1 * r1);
  }
  return total;
}

export class FreeSurface {
  up = new Vector3(0, 0, 1);
  worldUp = new Vector3(0, 0, 1);
  acceleration = new Vector3();
  velocity = new Vector3();
  previous = new Vector3();
  sample = new Vector3();

  constructor(profile, scale) {
    this.profile = profile;
    this.scale = scale;
    this.base = profile[0][1];
    this.mouth = profile.at(-1)[1];
    this.radius = profile.at(-1)[0];
    this.reset();
  }

  reset() {
    this.up.set(0, 0, 1);
    this.worldUp.copy(this.up);
    this.acceleration.set(0, 0, 0);
    this.motionInitialized = false;
    this.transverse = 0;
    this.offset = this.base;
  }

  orient(data, frame, dof, dt) {
    this.velocity.fromArray(data.qvel, dof);
    if (this.motionInitialized) {
      this.acceleration.lerp(
        this.sample
          .copy(this.velocity)
          .sub(this.previous)
          .multiplyScalar(1 / dt)
          .clampLength(0, 14),
        0.1,
      );
    }
    this.motionInitialized = true;
    this.previous.copy(this.velocity);
    this.worldUp
      .set(this.acceleration.x, this.acceleration.y, Math.max(3, 9.81 + this.acceleration.z))
      .normalize();
    this.up.copy(this.worldUp).applyQuaternion(frame.inverse);
    this.transverse = Math.hypot(this.up.x, this.up.y);
  }

  volume(offset) {
    const { up, transverse, profile, scale } = this;
    if (transverse < 0.001 && up.z > 0) return sectionVolume(profile, offset / up.z) * scale;
    let volume = 0;
    for (let i = 1; i < profile.length; i++) {
      const [r, z] = profile[i - 1];
      const [nextR, nextZ] = profile[i];
      const step = (nextZ - z) / 12;
      for (let j = 0; j < 12; j++) {
        const fraction = (j + 0.5) / 12;
        const radius = r + (nextR - r) * fraction;
        const d = (offset - up.z * (z + (j + 0.5) * step)) / Math.max(1e-8, transverse * radius);
        if (d <= -1) continue;
        const area = d >= 1 ? Math.PI : Math.acos(-d) + d * Math.sqrt(1 - d * d);
        volume += step * radius * radius * area;
      }
    }
    return volume * scale;
  }

  rim() {
    return this.up.z * this.mouth - this.transverse * this.radius;
  }

  fit(volume) {
    if (!volume) return;
    const { base, mouth, up, radius, transverse } = this;
    let low = Math.min(base * up.z, mouth * up.z) - transverse * radius;
    let high = Math.max(base * up.z, mouth * up.z) + transverse * radius;
    for (let i = 0; i < 13; i++) {
      const middle = (low + high) / 2;
      if (this.volume(middle) < volume) low = middle;
      else high = middle;
    }
    this.offset = (low + high) / 2;
  }
}
