import { Quaternion, Vector3 } from 'three';
import { PuddleField } from './puddle.js';

const gravity = new Vector3(0, 0, -9.81);
const interval = .008;
export const splashCapacity = 320;
export const splashStride = 7;
const cubicMetersPerMl = 1e-6;
const packetMl = 1;
const maxFlow = 125;
const room = 22;
const inlet = 18;
export const boilingTemperature = 100;
const jetLifetime = .36;
const jetSamples = Math.ceil(jetLifetime / interval) + 2;

class BodyFrame {
  position = new Vector3();
  rotation = new Quaternion();
  inverse = new Quaternion();
  constructor(body) { this.body = body; }
  read({ xpos, xquat }) {
    const i = this.body * 4;
    this.position.fromArray(xpos, this.body * 3);
    this.rotation.set(xquat[i + 1], xquat[i + 2], xquat[i + 3], xquat[i]);
    this.inverse.copy(this.rotation).conjugate();
  }
  local(point, target) { return target.copy(point).sub(this.position).applyQuaternion(this.inverse); }
  world(point, target) { return target.copy(point).applyQuaternion(this.rotation).add(this.position); }
}

function outletSpeed(openness) { return .38 + .75 * openness; }
function streamRadius(flow, speed) { return Math.sqrt(flow * cubicMetersPerMl / (Math.PI * speed)); }

function radiusAt(profile, z) {
  for (let i = 1; i < profile.length; i++) {
    const [r, h] = profile[i];
    if (z > h) continue;
    const [r0, h0] = profile[i - 1];
    return r0 + (r - r0) * Math.max(0, (z - h0) / (h - h0));
  }
  return profile.at(-1)[0];
}

function sectionVolume(profile, until) {
  let total = 0;
  for (let i = 1; i < profile.length; i++) {
    const [r0, z0] = profile[i - 1];
    if (until <= z0) break;
    const [r, z] = profile[i];
    const end = Math.min(z, until);
    const r1 = r0 + (r - r0) * ((end - z0) / (z - z0));
    total += Math.PI / 3 * (end - z0) * (r0 * r0 + r0 * r1 + r1 * r1);
  }
  return total;
}

export class Liquid {
  constructor(config) {
    this.config = config;
    this.frames = Object.fromEntries(Object.entries(config.bodies).map(([name, id]) => [name, new BodyFrame(id)]));
    this.bodyFrames = Object.values(this.frames);
    this.packets = Array.from({ length: splashCapacity }, () => ({
      p: new Vector3(), v: new Vector3(), volume: 0, age: 0, guided: false,
    }));
    this.waterProfile = config.flask.profile;
    this.scale = config.flask.capacity / sectionVolume(this.waterProfile, config.flask.mouth);
    this.output = new Float32Array(splashCapacity * splashStride);
    this.jetOutput = new Float32Array(jetSamples * 4);
    this.jetPackets = Array(jetSamples);
    this.outlet = new Vector3();
    this.jetImpact = new Vector3();
    this.old = new Vector3();
    this.a = new Vector3();
    this.b = new Vector3();
    this.c = new Vector3();
    this.axis = new Vector3();
    this.start = new Vector3();
    this.end = new Vector3();
    this.puddle = new PuddleField(config.desk);
    this.reset();
  }

  reset() {
    this.time = 0;
    this.emission = 0;
    this.stored = 0;
    this.lastLevel = 0;
    this.lastVolume = -1;
    this.temperature = room;
    this.wet = 0;
    this.boiling = false;
    this.cursor = 0;
    this.sequence = 0;
    this.jetIndex = 0;
    this.impactIndex = 0;
    this.impactTime = -Infinity;
    this.jetPackets.fill(null);
    this.openness = 0;
    this.live = 0;
    this.spilled = 0;
    this.puddle.reset();
    for (const packet of this.packets) packet.volume = 0;
  }

  level() {
    const volume = this.stored;
    if (volume === this.lastVolume) return this.lastLevel;
    let lower = this.waterProfile[0][1], upper = this.config.flask.mouth;
    for (let i = 0; i < 12; i++) {
      const middle = (lower + upper) * .5;
      if (sectionVolume(this.waterProfile, middle) * this.scale > volume) upper = middle;
      else lower = middle;
    }
    this.lastVolume = volume;
    this.lastLevel = (lower + upper) * .5;
    return this.lastLevel;
  }

  radius(z) { return radiusAt(this.waterProfile, z); }

  addPacket(position, velocity, volume = packetMl, flow = 0) {
    for (let i = 0; i < splashCapacity; i++) {
      const packet = this.packets[this.cursor];
      this.cursor = (this.cursor + 1) % splashCapacity;
      if (packet.volume) continue;
      packet.p.copy(position);
      packet.v.copy(velocity);
      packet.age = 0;
      packet.guided = false;
      packet.jet = flow ? ++this.jetIndex : 0;
      packet.flow = flow;
      if (packet.jet) this.jetPackets[packet.jet % jetSamples] = packet;
      packet.volume = volume;
      this.live++;
      return true;
    }
    return false;
  }

  emit(openness) {
    const { nozzle } = this.frames;
    this.a.set(0, 0, this.config.outlet - .0015);
    nozzle.world(this.a, this.outlet);
    const flow = maxFlow * openness;
    const speed = outletSpeed(openness);
    this.emission += flow * interval;
    while (this.emission >= packetMl) {
      const angle = this.sequence++ * 2.399963;
      this.a.set(.0003 * Math.cos(angle), .0003 * Math.sin(angle), this.config.outlet - .0015);
      nozzle.world(this.a, this.start);
      this.end.set(.010 * Math.cos(angle), .010 * Math.sin(angle), -speed).applyQuaternion(nozzle.rotation);
      if (!this.addPacket(this.start, this.end, packetMl, flow)) break;
      this.emission -= packetMl;
    }
  }

  breakJet(packet, impact = packet.p) {
    if (!packet.jet) return;
    if (packet.jet > this.impactIndex) {
      this.impactIndex = packet.jet;
      this.impactTime = this.time;
      this.jetImpact.copy(impact);
    }
    packet.jet = 0;
  }

  guide(packet) {
    const profile = this.config.funnel;
    const top = profile.at(-1)[1];
    const { funnel } = this.frames;
    const a = funnel.local(this.old, this.a);
    const b = funnel.local(packet.p, this.b);
    if (!packet.guided && a.z >= top && b.z < top) {
      const t = (a.z - top) / (a.z - b.z);
      const x = a.x + t * (b.x - a.x);
      const y = a.y + t * (b.y - a.y);
      packet.guided = x * x + y * y < profile.at(-1)[0] ** 2;
    }
    if (b.z < 0 || b.z > top + .002) packet.guided = false;
    if (!packet.guided) {
      if (b.z > 0 && b.z < top) {
        const r = Math.hypot(b.x, b.y);
        const wall = radiusAt(profile, b.z);
        if (Math.hypot(a.x, a.y) >= radiusAt(profile, a.z) && r < wall && r > .0001) {
          this.c.set(b.x / r, b.y / r, -.5).normalize().applyQuaternion(funnel.rotation);
          const inward = packet.v.dot(this.c);
          if (inward < 0) packet.v.addScaledVector(this.c, -1.2 * inward);
          b.x *= (wall + .002) / r;
          b.y *= (wall + .002) / r;
          funnel.world(b, packet.p);
          this.breakJet(packet);
        }
      }
      return;
    }
    const r = Math.hypot(b.x, b.y);
    const wall = radiusAt(profile, b.z) - .0006;
    if (r <= wall) return;
    const slope = b.z > profile[1][1] ? (profile[2][0] - profile[1][0]) / (profile[2][1] - profile[1][1]) : 0;
    this.c.set(b.x / r, b.y / r, -slope).normalize().applyQuaternion(funnel.rotation);
    const normalSpeed = packet.v.dot(this.c);
    if (normalSpeed > 0) packet.v.addScaledVector(this.c, -normalSpeed).multiplyScalar(.87);
    b.x *= wall / r;
    b.y *= wall / r;
    funnel.world(b, packet.p);
    this.breakJet(packet);
  }

  collect(packet, sealed) {
    const { flask } = this.frames;
    const { mouth, radius } = this.config.flask;
    const a = flask.local(this.old, this.a);
    const b = flask.local(packet.p, this.b);
    if (a.z < mouth || b.z >= mouth) return false;
    const t = (a.z - mouth) / (a.z - b.z);
    const x = a.x + t * (b.x - a.x);
    const y = a.y + t * (b.y - a.y);
    const r = Math.hypot(x, y);
    if (r > this.config.shell.at(-1)[0]) return false;
    this.breakJet(packet, this.c.copy(this.old).lerp(packet.p, t));
    if (!sealed && r < radius) {
      const accepted = Math.min(packet.volume, this.config.flask.capacity - this.stored);
      if (accepted > 0) {
        this.temperature = (this.temperature * this.stored + inlet * accepted) / (this.stored + accepted);
        this.stored += accepted;
        packet.volume -= accepted;
        if (packet.volume <= 1e-7) return true;
      }
    }
    const angle = r > .004 ? Math.atan2(y, x) : this.sequence++ * 2.399963;
    const rim = this.config.shell.at(-1)[0] + .003;
    this.a.set(rim * Math.cos(angle), rim * Math.sin(angle), mouth - .001);
    flask.world(this.a, packet.p);
    packet.v.set(.22 * Math.cos(angle), .22 * Math.sin(angle), .06).applyQuaternion(flask.rotation);
    packet.guided = false;
    return false;
  }

  deflectFromFlask(packet) {
    const { flask } = this.frames;
    const shell = this.config.shell;
    const hit = flask.local(packet.p, this.a);
    if (hit.z > shell.at(-1)[1] || hit.z < shell[0][1]) return;
    const r = Math.hypot(hit.x, hit.y);
    const radius = radiusAt(shell, hit.z) + .001;
    if (r >= radius) return;
    const before = flask.local(this.old, this.b);
    const beforeRadius = Math.hypot(before.x, before.y);
    if (before.z <= shell.at(-1)[1] && beforeRadius < radiusAt(shell, before.z) - .005) return;
    const angle = Math.atan2(r > .0001 ? hit.y : before.y, r > .0001 ? hit.x : before.x);
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const slope = (radiusAt(shell, hit.z + .001) - radiusAt(shell, hit.z - .001)) / .002;
    this.c.set(dx, dy, -slope).normalize().applyQuaternion(flask.rotation);
    const inward = packet.v.dot(this.c);
    if (inward < 0) packet.v.addScaledVector(this.c, -1.12 * inward).multiplyScalar(.78);
    hit.x = radius * dx;
    hit.y = radius * dy;
    flask.world(hit, packet.p);
    this.breakJet(packet);
  }

  deposit(p, z, volume) {
    this.spilled += volume;
    if (z === this.config.desk.z) this.puddle.deposit(p.x, p.y, volume);
  }

  advance(sealed) {
    const { desk, floor } = this.config;
    for (const packet of this.packets) {
      if (!packet.volume) continue;
      packet.age += interval;
      this.old.copy(packet.p);
      packet.v.addScaledVector(gravity, interval);
      packet.p.addScaledVector(packet.v, interval);
      this.guide(packet);
      let done = this.collect(packet, sealed);
      if (!done) {
        this.deflectFromFlask(packet);
        const { x, y, z } = packet.p;
        const onTable = x >= desk.x[0] && x <= desk.x[1] && y >= desk.y[0] && y <= desk.y[1];
        const surface = onTable && this.old.z >= desk.z ? desk.z : floor;
        if (z <= surface) {
          const crossing = Math.max(0, Math.min(1, (this.old.z - surface) / Math.max(1e-6, this.old.z - z)));
          this.breakJet(packet, this.c.copy(this.old).lerp(packet.p, crossing));
          this.deposit(packet.p, surface, packet.volume);
          done = true;
        }
      }
      if (done || packet.age > 4) { packet.volume = 0; this.live--; }
    }
  }

  heat(power, sealed) {
    const { flask, heater } = this.frames;
    const { mouth, radius, base } = this.config.flask;
    const surface = this.level();
    this.axis.set(0, 0, 1).applyQuaternion(flask.rotation);
    this.wet = 0;
    if (!sealed && this.stored > 0 && this.axis.z < .98) {
      this.a.set(0, 0, -1).applyQuaternion(flask.inverse);
      const horizontal = Math.hypot(this.a.x, this.a.y);
      const lip = Math.max(base, mouth - radius * horizontal / Math.max(.02, this.axis.z));
      const excess = this.stored - sectionVolume(this.waterProfile, lip) * this.scale;
      if (excess > .1) {
        const amount = Math.min(excess, 170 * interval);
        this.a.set(this.a.x * radius / horizontal, this.a.y * radius / horizontal, mouth - .002);
        flask.world(this.a, this.start);
        this.end.set(.12 * this.a.x / radius, .12 * this.a.y / radius, .03).applyQuaternion(flask.rotation);
        if (this.addPacket(this.start, this.end, amount)) this.stored -= amount;
      }
    }
    if (!this.stored) {
      this.temperature = room;
      this.boiling = false;
      return;
    }
    if (!sealed) {
      const [tip, top] = this.config.heater;
      for (let i = 0; i < 8; i++) {
        this.a.set(0, 0, tip + (top - tip) * (i + .5) / 8);
        heater.world(this.a, this.start);
        flask.local(this.start, this.b);
        if (this.b.z > base && this.b.z < surface && Math.hypot(this.b.x, this.b.y) < radiusAt(this.waterProfile, this.b.z)) this.wet += .125;
      }
    }
    const watts = (power ? 800 * 24 * this.wet : 0) - (this.temperature - room) * 2.5;
    this.temperature += watts * interval / (4.184 * Math.max(10, this.stored));
    this.boiling = this.temperature >= boilingTemperature - .05;
    if (this.temperature > boilingTemperature) {
      this.temperature = boilingTemperature;
      this.stored = Math.max(0, this.stored - watts * interval / 2257);
    }
  }

  update(data, openness, power, sealed) {
    this.openness = openness;
    if (!this.live && !openness && !this.stored) {
      this.puddle.update(data.time - this.time);
      this.time = data.time;
      this.emission = 0;
      return;
    }
    if (data.time - this.time < interval - 1e-6) return;
    this.time += interval;
    for (const frame of this.bodyFrames) frame.read(data);
    if (openness) this.emit(openness);
    if (this.live) this.advance(sealed);
    this.heat(power, sealed);
    this.puddle.update(interval);
  }

  snapshot() {
    let count = 0, jetCount = 0, firstJet = this.jetIndex + 1;
    if (this.openness > .035) {
      this.outlet.toArray(this.jetOutput, 0);
      this.jetOutput[3] = streamRadius(maxFlow * this.openness, outletSpeed(this.openness));
      jetCount = 4;
    }
    for (let id = this.jetIndex; id > 0 && jetCount < this.jetOutput.length; id--) {
      const packet = this.jetPackets[id % jetSamples];
      if (!packet?.volume || packet.jet !== id || packet.age > jetLifetime) break;
      const x = this.jetOutput[jetCount - 4] - packet.p.x;
      const y = this.jetOutput[jetCount - 3] - packet.p.y;
      const z = this.jetOutput[jetCount - 2] - packet.p.z;
      if (jetCount && x*x + y*y + z*z > .115**2) break;
      if (jetCount && x*x + y*y + z*z < 1e-7) continue;
      const speed = Math.max(.4, packet.v.length());
      packet.p.toArray(this.jetOutput, jetCount);
      this.jetOutput[jetCount + 3] = streamRadius(packet.flow, speed);
      jetCount += 4;
      firstJet = id;
    }
    if (jetCount >= 8 && jetCount < this.jetOutput.length &&
        this.impactIndex === firstJet - 1 && this.time - this.impactTime < .035 &&
        this.jetImpact.distanceToSquared(this.a.fromArray(this.jetOutput, jetCount - 4)) < .036**2) {
      this.jetImpact.toArray(this.jetOutput, jetCount);
      this.jetOutput[jetCount + 3] = this.jetOutput[jetCount - 1];
      jetCount += 4;
    }
    if (jetCount < 8) firstJet = this.jetIndex + 1;
    for (const packet of this.packets) {
      if (!packet.volume || packet.jet >= firstJet) continue;
      packet.p.toArray(this.output, count);
      packet.v.toArray(this.output, count + 3);
      this.output[count + 6] = packet.volume * cubicMetersPerMl;
      count += splashStride;
    }
    return {
      puddle: this.puddle.snapshot(),
      jet: this.jetOutput.subarray(0, jetCount >= 8 ? jetCount : 0),
      packets: this.output.subarray(0, count),
    };
  }
}
