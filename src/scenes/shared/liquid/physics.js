import { Quaternion, Vector3 } from 'three';
import { PuddleField } from './puddle.js';
import { FreeSurface, radiusAt, sectionVolume } from './surface.js';

const gravity = new Vector3(0, 0, -9.81);
const interval = 0.008;
export const splashCapacity = 320;
export const splashStride = 7;
const cubicMetersPerMl = 1e-6;
const room = 22;
const inlet = 18;
export const boilingTemperature = 100;
const jetLifetime = 0.36;
const jetSamples = Math.ceil(jetLifetime / interval) + 2;
const emptyFlow = new Float32Array(0);

class BodyFrame {
  position = new Vector3();
  rotation = new Quaternion();
  inverse = new Quaternion();
  constructor(body) {
    this.body = body;
  }
  read({ xpos, xquat }) {
    const i = this.body * 4;
    this.position.fromArray(xpos, this.body * 3);
    this.rotation.set(xquat[i + 1], xquat[i + 2], xquat[i + 3], xquat[i]);
    this.inverse.copy(this.rotation).conjugate();
  }
  local(point, target) {
    return target.copy(point).sub(this.position).applyQuaternion(this.inverse);
  }
  world(point, target) {
    return target.copy(point).applyQuaternion(this.rotation).add(this.position);
  }
}

function outletSpeed(openness) {
  return 0.38 + 0.75 * openness;
}
function streamRadius(flow, speed) {
  return Math.sqrt((flow * cubicMetersPerMl) / (Math.PI * speed));
}

export class Liquid {
  constructor(config, sharedSpills) {
    this.config = config;
    this.maxFlow = config.maxFlow ?? 125;
    this.packetMl = config.packetMl ?? 1;
    this.frames = Object.fromEntries(
      Object.entries(config.bodies).map(([name, id]) => [name, new BodyFrame(id)]),
    );
    this.bodyFrames = Object.values(this.frames);
    this.packets = Array.from({ length: splashCapacity }, () => ({
      p: new Vector3(),
      v: new Vector3(),
      volume: 0,
      age: 0,
      guided: false,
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
    this.ownsSpillFields = !sharedSpills;
    this.puddle = sharedSpills?.puddle ?? new PuddleField(config.desk);
    this.surfaces =
      sharedSpills?.surfaces ??
      (config.surfaces ?? []).map((surface) => ({ ...surface, puddle: new PuddleField(surface) }));
    this.freeSurface = config.freeSurface ? new FreeSurface(this.waterProfile, this.scale) : null;
    this.reset();
  }

  transferTo(target) {
    for (const key of Object.keys(this)) {
      if (['config', 'frames', 'bodyFrames', 'vesselDof'].includes(key)) continue;
      [this[key], target[key]] = [target[key], this[key]];
    }
  }

  setVessel(body, dof) {
    this.frames.flask.body = body;
    this.vesselDof = dof;
    this.freeSurface?.reset();
  }

  resetDispensing() {
    this.emitted = 0;
    this.emission = 0;
  }

  reset(time = 0) {
    this.time = time;
    this.resetDispensing();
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
    if (this.ownsSpillFields) {
      this.puddle.reset();
      for (const { puddle } of this.surfaces) puddle.reset();
    }
    this.freeSurface?.reset();
    for (const packet of this.packets) packet.volume = 0;
  }

  level() {
    const volume = this.stored;
    if (volume === this.lastVolume) return this.lastLevel;
    let lower = this.waterProfile[0][1],
      upper = this.config.flask.mouth;
    for (let i = 0; i < 12; i++) {
      const middle = (lower + upper) * 0.5;
      if (sectionVolume(this.waterProfile, middle) * this.scale > volume) upper = middle;
      else lower = middle;
    }
    this.lastVolume = volume;
    this.lastLevel = (lower + upper) * 0.5;
    return this.lastLevel;
  }

  radius(z) {
    return radiusAt(this.waterProfile, z);
  }

  addPacket(position, velocity, volume = this.packetMl, flow = 0) {
    for (let i = 0; i < splashCapacity; i++) {
      const packet = this.packets[this.cursor];
      this.cursor = (this.cursor + 1) % splashCapacity;
      if (packet.volume) continue;
      packet.p.copy(position);
      packet.v.copy(velocity);
      packet.age = 0;
      packet.guided = false;
      packet.inside = false;
      packet.jet = flow ? ++this.jetIndex : 0;
      packet.flow = flow;
      if (packet.jet) this.jetPackets[packet.jet % jetSamples] = packet;
      packet.volume = volume;
      this.live++;
      return true;
    }
    return false;
  }

  emit(openness, limit) {
    const { nozzle } = this.frames;
    this.a.set(0, 0, this.config.outlet - 0.0015);
    nozzle.world(this.a, this.outlet);
    const flow = this.maxFlow * openness;
    const speed = outletSpeed(openness);
    this.emission = Math.min(limit - this.emitted, this.emission + flow * interval);
    while (this.emitted < limit) {
      const amount = Math.min(this.packetMl, limit - this.emitted);
      if (this.emission < amount - 1e-8) break;
      const angle = this.sequence++ * 2.399963;
      this.a.set(0.0003 * Math.cos(angle), 0.0003 * Math.sin(angle), this.config.outlet - 0.0015);
      nozzle.world(this.a, this.start);
      this.end.set(0.01 * Math.cos(angle), 0.01 * Math.sin(angle), -speed).applyQuaternion(nozzle.rotation);
      if (!this.addPacket(this.start, this.end, amount, flow)) break;
      this.emission = Math.max(0, this.emission - amount);
      this.emitted += amount;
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
    if (!profile) return;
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
    if (b.z < 0 || b.z > top + 0.002) packet.guided = false;
    if (!packet.guided) {
      if (b.z > 0 && b.z < top) {
        const r = Math.hypot(b.x, b.y);
        const wall = radiusAt(profile, b.z);
        if (Math.hypot(a.x, a.y) >= radiusAt(profile, a.z) && r < wall && r > 0.0001) {
          this.c
            .set(b.x / r, b.y / r, -0.5)
            .normalize()
            .applyQuaternion(funnel.rotation);
          const inward = packet.v.dot(this.c);
          if (inward < 0) packet.v.addScaledVector(this.c, -1.2 * inward);
          b.x *= (wall + 0.002) / r;
          b.y *= (wall + 0.002) / r;
          funnel.world(b, packet.p);
          this.breakJet(packet);
        }
      }
      return;
    }
    const r = Math.hypot(b.x, b.y);
    const wall = radiusAt(profile, b.z) - 0.0006;
    if (r <= wall) return;
    const slope = b.z > profile[1][1] ? (profile[2][0] - profile[1][0]) / (profile[2][1] - profile[1][1]) : 0;
    this.c
      .set(b.x / r, b.y / r, -slope)
      .normalize()
      .applyQuaternion(funnel.rotation);
    const normalSpeed = packet.v.dot(this.c);
    if (normalSpeed > 0) packet.v.addScaledVector(this.c, -normalSpeed).multiplyScalar(0.87);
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
    if (this.freeSurface && !sealed && (packet.inside || (a.z >= mouth && b.z < mouth))) {
      if (!packet.inside) {
        const t = (a.z - mouth) / (a.z - b.z);
        packet.inside = Math.hypot(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)) < radius;
      }
      if (packet.inside && b.z < mouth) {
        const { up, offset } = this.freeSurface;
        const base = this.config.flask.base;
        const fill = this.stored ? offset : up.z * base;
        const da = this.stored ? up.dot(a) - fill : a.z - base;
        const db = this.stored ? up.dot(b) - fill : b.z - base;
        const t = db >= 0 ? 1 : Math.max(0, da / Math.max(1e-8, da - db));
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        const z = a.z + (b.z - a.z) * t;
        if (Math.hypot(x, y) <= radiusAt(this.waterProfile, z)) {
          if (db >= 0 && b.z > base) return false;
          const accepted = Math.min(packet.volume, this.config.flask.capacity - this.stored);
          if (accepted > 0) {
            this.stored += accepted;
            this.freeSurface.fit(this.stored);
            this.breakJet(packet, this.c.copy(this.old).lerp(packet.p, t));
            packet.volume -= accepted;
            if (packet.volume <= 1e-7) return true;
          }
        }
        if (this.stored >= this.config.flask.capacity) {
          packet.inside = false;
          this.splashFromRim(packet, b.x, b.y);
          return false;
        }
        const wall = radiusAt(this.waterProfile, Math.max(base, Math.min(b.z, mouth)));
        const r = Math.hypot(b.x, b.y);
        if (r > wall && r > 1e-6) {
          this.c.set(b.x / r, b.y / r, 0).applyQuaternion(flask.rotation);
          const speed = packet.v.dot(this.c);
          if (speed > 0) packet.v.addScaledVector(this.c, -1.2 * speed);
          b.x *= (wall - 0.0003) / r;
          b.y *= (wall - 0.0003) / r;
        }
        b.z = Math.max(base + 0.0003, b.z);
        flask.world(b, packet.p);
        return false;
      }
      packet.inside = false;
    }
    if (a.z < mouth || b.z >= mouth) return false;
    const t = (a.z - mouth) / (a.z - b.z);
    const x = a.x + t * (b.x - a.x);
    const y = a.y + t * (b.y - a.y);
    const r = Math.hypot(x, y);
    if (r > this.config.shell.at(-1)[0]) return false;
    this.breakJet(packet, this.c.copy(this.old).lerp(packet.p, t));
    if (!this.freeSurface && !sealed && r < radius) {
      const accepted = Math.min(packet.volume, this.config.flask.capacity - this.stored);
      if (accepted > 0) {
        this.temperature = (this.temperature * this.stored + inlet * accepted) / (this.stored + accepted);
        this.stored += accepted;
        packet.volume -= accepted;
        if (packet.volume <= 1e-7) return true;
      }
    }
    this.splashFromRim(packet, x, y);
    return false;
  }

  splashFromRim(packet, x, y) {
    const { flask } = this.frames;
    const angle = Math.hypot(x, y) > 0.004 ? Math.atan2(y, x) : this.sequence++ * 2.399963;
    const rim = this.config.shell.at(-1)[0] + 0.003;
    this.a.set(rim * Math.cos(angle), rim * Math.sin(angle), this.config.flask.mouth - 0.001);
    flask.world(this.a, packet.p);
    packet.v.set(0.22 * Math.cos(angle), 0.22 * Math.sin(angle), 0.06).applyQuaternion(flask.rotation);
    packet.guided = false;
  }

  deflectFromFlask(packet) {
    const { flask } = this.frames;
    const shell = this.config.shell;
    const hit = flask.local(packet.p, this.a);
    if (hit.z > shell.at(-1)[1] || hit.z < shell[0][1]) return;
    const r = Math.hypot(hit.x, hit.y);
    const radius = radiusAt(shell, hit.z) + 0.001;
    if (r >= radius) return;
    const before = flask.local(this.old, this.b);
    const beforeRadius = Math.hypot(before.x, before.y);
    if (before.z <= shell.at(-1)[1] && beforeRadius < radiusAt(shell, before.z) - 0.005) return;
    const angle = Math.atan2(r > 0.0001 ? hit.y : before.y, r > 0.0001 ? hit.x : before.x);
    const dx = Math.cos(angle),
      dy = Math.sin(angle);
    const slope = (radiusAt(shell, hit.z + 0.001) - radiusAt(shell, hit.z - 0.001)) / 0.002;
    this.c.set(dx, dy, -slope).normalize().applyQuaternion(flask.rotation);
    const inward = packet.v.dot(this.c);
    if (inward < 0) packet.v.addScaledVector(this.c, -1.12 * inward).multiplyScalar(0.78);
    hit.x = radius * dx;
    hit.y = radius * dy;
    flask.world(hit, packet.p);
    this.breakJet(packet);
  }

  deposit(p, z, volume) {
    this.spilled += volume;
    const surface = this.surfaces.find((surface) => surface.z === z);
    if (surface) surface.puddle.deposit(p.x, p.y, volume);
    else if (z === this.config.desk.z) this.puddle.deposit(p.x, p.y, volume);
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
        if (!packet.inside) this.deflectFromFlask(packet);
        const { x, y, z } = packet.p;
        const onTable = x >= desk.x[0] && x <= desk.x[1] && y >= desk.y[0] && y <= desk.y[1];
        let surface = onTable && this.old.z >= desk.z ? desk.z : floor;
        for (const top of this.surfaces) {
          if (this.old.z < top.z || z > top.z || top.z < surface) continue;
          const t = (this.old.z - top.z) / (this.old.z - z);
          const ix = this.old.x + (x - this.old.x) * t,
            iy = this.old.y + (y - this.old.y) * t;
          if (ix >= top.x[0] && ix <= top.x[1] && iy >= top.y[0] && iy <= top.y[1]) surface = top.z;
        }
        if (z <= surface) {
          const crossing = Math.max(0, Math.min(1, (this.old.z - surface) / Math.max(1e-6, this.old.z - z)));
          const impact = this.c.copy(this.old).lerp(packet.p, crossing);
          this.breakJet(packet, impact);
          this.deposit(impact, surface, packet.volume);
          done = true;
        }
      }
      if (done || packet.age > 4) {
        packet.volume = 0;
        this.live--;
      }
    }
  }

  spill(sealed) {
    if (sealed || !this.stored) return;
    const { flask } = this.frames;
    const { mouth, radius, base } = this.config.flask;
    this.axis.set(0, 0, 1).applyQuaternion(flask.rotation);
    if (!this.freeSurface && this.axis.z >= 0.98) return;
    if (this.freeSurface) this.a.copy(this.freeSurface.up).negate();
    else this.a.set(0, 0, -1).applyQuaternion(flask.inverse);
    const horizontal = Math.hypot(this.a.x, this.a.y);
    const lip = Math.max(base, mouth - (radius * horizontal) / Math.max(0.02, this.axis.z));
    const retained = this.freeSurface
      ? this.freeSurface.volume(this.freeSurface.rim())
      : sectionVolume(this.waterProfile, lip) * this.scale;
    const excess = this.stored - retained;
    if (excess <= 0.1) return;
    const amount = Math.min(excess, 170 * interval);
    if (horizontal < 1e-6) this.a.set(radius, 0, mouth - 0.002);
    else this.a.set((this.a.x * radius) / horizontal, (this.a.y * radius) / horizontal, mouth - 0.002);
    flask.world(this.a, this.start);
    this.end
      .set((0.12 * this.a.x) / radius, (0.12 * this.a.y) / radius, 0.03)
      .applyQuaternion(flask.rotation);
    if (this.addPacket(this.start, this.end, amount)) this.stored -= amount;
  }

  heat(power, sealed) {
    const { flask, heater } = this.frames;
    if (!heater) return;
    const { radius, base } = this.config.flask;
    const surface = this.level();
    this.wet = 0;
    if (!this.stored) {
      this.temperature = room;
      this.boiling = false;
      return;
    }
    if (!sealed) {
      const [tip, top] = this.config.heater;
      for (let i = 0; i < 8; i++) {
        this.a.set(0, 0, tip + ((top - tip) * (i + 0.5)) / 8);
        heater.world(this.a, this.start);
        flask.local(this.start, this.b);
        if (
          this.b.z > base &&
          this.b.z < surface &&
          Math.hypot(this.b.x, this.b.y) < radiusAt(this.waterProfile, this.b.z)
        )
          this.wet += 0.125;
      }
    }
    const watts = (power ? 800 * 24 * this.wet : 0) - (this.temperature - room) * 2.5;
    this.temperature += (watts * interval) / (4.184 * Math.max(10, this.stored));
    this.boiling = this.temperature >= boilingTemperature - 0.05;
    if (this.temperature > boilingTemperature) {
      this.temperature = boilingTemperature;
      this.stored = Math.max(0, this.stored - (watts * interval) / 2257);
    }
  }

  update(data, openness, power, sealed, limit = Infinity) {
    this.openness = openness;
    if (!this.live && !openness && !this.stored) {
      this.updatePuddles(data.time - this.time);
      this.time = data.time;
      this.emission = 0;
      return;
    }
    if (data.time - this.time < interval - 1e-6) return;
    this.time += interval;
    for (const frame of this.bodyFrames) frame.read(data);
    if (this.freeSurface) {
      this.freeSurface.orient(data, this.frames.flask, this.vesselDof, interval);
      this.freeSurface.fit(this.stored);
    }
    if (openness) this.emit(openness, limit);
    if (this.live) this.advance(sealed);
    this.spill(sealed);
    this.heat(power, sealed);
    this.updatePuddles(interval);
  }

  updatePuddles(dt) {
    if (!this.ownsSpillFields) return;
    this.puddle.update(dt);
    for (const { puddle } of this.surfaces) puddle.update(dt);
  }

  snapshot() {
    return { puddle: this.puddle.snapshot(), ...this.flowSnapshot() };
  }

  flowSnapshot() {
    if (!this.live && !this.openness) return { jet: emptyFlow, packets: emptyFlow };
    let count = 0,
      jetCount = 0,
      firstJet = this.jetIndex + 1;
    if (this.openness > 0.035) {
      this.outlet.toArray(this.jetOutput, 0);
      this.jetOutput[3] = streamRadius(this.maxFlow * this.openness, outletSpeed(this.openness));
      jetCount = 4;
    }
    for (let id = this.jetIndex; id > 0 && jetCount < this.jetOutput.length; id--) {
      const packet = this.jetPackets[id % jetSamples];
      if (!packet?.volume || packet.jet !== id || packet.age > jetLifetime) break;
      const x = this.jetOutput[jetCount - 4] - packet.p.x;
      const y = this.jetOutput[jetCount - 3] - packet.p.y;
      const z = this.jetOutput[jetCount - 2] - packet.p.z;
      if (jetCount && x * x + y * y + z * z > 0.115 ** 2) break;
      if (jetCount && x * x + y * y + z * z < 1e-7) continue;
      const speed = Math.max(0.4, packet.v.length());
      packet.p.toArray(this.jetOutput, jetCount);
      this.jetOutput[jetCount + 3] = streamRadius(packet.flow, speed);
      jetCount += 4;
      firstJet = id;
    }
    if (
      jetCount >= 8 &&
      jetCount < this.jetOutput.length &&
      this.impactIndex === firstJet - 1 &&
      this.time - this.impactTime < 0.035 &&
      this.jetImpact.distanceToSquared(this.a.fromArray(this.jetOutput, jetCount - 4)) < 0.036 ** 2
    ) {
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
      jet: jetCount >= 8 ? this.jetOutput.subarray(0, jetCount) : emptyFlow,
      packets: count ? this.output.subarray(0, count) : emptyFlow,
    };
  }
}
