import { handClosure } from '@lite/teleop/hand-skills.js';
import { BarcodeScanner } from '@lite/shared/barcode/scanner.js';

export const catchUp = true;

const settleSeconds = 0.16;
const maxOrderUnits = 6;
const randomInt = (low, high) => low + Math.floor(Math.random() * (high - low + 1));

function orderLines(stock, previous) {
  let lines, signature;
  do {
    const types = [...stock.keys()];
    for (let i = types.length - 1; i > 0; i--) {
      const j = randomInt(0, i);
      [types[i], types[j]] = [types[j], types[i]];
    }
    const count = randomInt(2, Math.min(4, types.length));
    let remaining = maxOrderUnits;
    lines = types.slice(0, count).map((sku, i) => {
      const quantity = randomInt(1, Math.min(stock.get(sku), remaining - (count - i - 1)));
      remaining -= quantity;
      return { sku, quantity, scanned: 0, packed: 0 };
    });
    signature = lines
      .map(({ sku, quantity }) => `${sku}:${quantity}`)
      .sort()
      .join();
  } while (signature === previous);
  return { lines, signature };
}

class OrderPicking {
  constructor(runtime) {
    this.meta = runtime.meta.supermarket;
    this.stock = new Map();
    this.units = new Map();
    this.surfaces = new Map();
    this.byBody = new Map();
    for (const unit of this.meta.units) {
      const surface = { ...unit, neighbors: [] };
      this.stock.set(unit.sku, (this.stock.get(unit.sku) || 0) + 1);
      this.units.set(unit.serial, surface);
      this.surfaces.set(unit.label, surface);
      this.byBody.set(unit.body, surface);
    }
    this.project = (scanner) => {
      if (this.result !== 'pending') return;
      for (let i = 0; i < scanner.surfaces.length; i++) {
        const unit = this.surfaces.get(scanner.surfaces[i]);
        scanner.readable[i] = unit?.held && !unit.resting ? 1 : 0;
      }
    };
    this.scanner = new BarcodeScanner(
      this.meta,
      runtime.model,
      (samples, geom) => (samples.length ? this.surfaces.get(geom)?.serial : null),
      { maxRange: 0.95, confirm: false },
    );
    this.supported = [];
  }

  reset() {
    const { lines, signature } = orderLines(this.stock, this.signature);
    this.lines = lines;
    this.signature = signature;
    const previous = this.number;
    do {
      this.number = randomInt(100, 999);
    } while (this.number === previous);
    this.result = 'pending';
    this.issue = null;
    this.last = null;
    this.unscanned = 0;
    this.scanner.reset();
    for (const unit of this.units.values()) {
      unit.scanned = false;
      unit.packed = false;
      unit.since = Infinity;
    }
  }

  scan(serial) {
    const unit = this.units.get(serial);
    if (!unit || unit.scanned) return;
    const line = this.lines.find((entry) => entry.sku === unit.sku);
    this.last = { sku: unit.sku, serial };
    if (!line || line.scanned >= line.quantity) {
      this.result = 'failed';
      this.issue = line ? 'extra' : 'wrong';
    } else if (!unit.packed) {
      unit.scanned = true;
      line.scanned++;
    }
  }

  updateBasket({ data, model, hands }) {
    const { center, body, opening, height } = this.meta.basket;
    const { xipos, qvel } = data;
    const supported = this.supported;
    supported.length = 0;
    for (const unit of this.units.values()) {
      const i = unit.body * 3;
      unit.inside =
        Math.abs(xipos[i] - center[0]) < opening[0] - 0.007 &&
        Math.abs(xipos[i + 1] - center[1]) < opening[1] - 0.007 &&
        xipos[i + 2] > center[2] + 0.012 &&
        xipos[i + 2] < center[2] + height;
      unit.support = false;
      unit.resting = false;
      unit.fingers = 0;
      unit.neighbors.length = 0;
    }
    const contacts = data.contact,
      parents = model.geom_bodyid,
      mask = this.scanner.fingerMask;
    for (let i = 0; i < data.ncon; i++) {
      const contact = contacts.get(i);
      const a = contact.geom1,
        b = contact.geom2,
        bodyA = parents[a],
        bodyB = parents[b];
      const first = this.byBody.get(bodyA),
        second = this.byBody.get(bodyB);
      if (first || second) {
        const up = contact.frame[2];
        if (first) {
          first.fingers |= mask[b];
          first.resting ||= !mask[b] && up < -0.35;
        }
        if (second) {
          second.fingers |= mask[a];
          second.resting ||= !mask[a] && up > 0.35;
        }
      }
      if (first?.inside) {
        if (bodyB === body) first.support = true;
        if (second?.inside) first.neighbors.push(second);
      }
      if (second?.inside) {
        if (bodyA === body) second.support = true;
        if (first?.inside) second.neighbors.push(first);
      }
      contact.delete();
    }
    contacts.delete();
    for (const unit of this.units.values()) if (unit.support) supported.push(unit);
    for (let i = 0; i < supported.length; i++) {
      for (const other of supported[i].neighbors) {
        if (other.support) continue;
        other.support = true;
        supported.push(other);
      }
    }
    this.unscanned = 0;
    for (const line of this.lines) line.packed = 0;
    for (const unit of this.units.values()) {
      const v = unit.dof,
        fingers = unit.fingers;
      unit.held = hands.some((hand, i) => ((fingers >>> (2 * i)) & 3) === 3 && handClosure(hand) > 0.25);
      const quiet =
        Math.hypot(qvel[v], qvel[v + 1], qvel[v + 2]) < 0.095 &&
        Math.hypot(qvel[v + 3], qvel[v + 4], qvel[v + 5]) < 2.2;
      if (!unit.inside || !unit.support || unit.held) unit.since = Infinity;
      else if (quiet) unit.since = Math.min(unit.since, data.time);
      else if (!unit.packed) unit.since = Infinity;
      unit.packed = data.time - unit.since >= settleSeconds;
      if (!unit.packed) continue;
      if (unit.scanned) this.lines.find(({ sku }) => sku === unit.sku).packed++;
      else this.unscanned++;
    }
  }

  snapshot(runtime) {
    if (this.result === 'pending') this.updateBasket(runtime);
    this.scanner.update(runtime, this.project);
    if (this.result === 'pending') {
      if (this.scanner.read) this.scan(this.scanner.read);
      if (
        this.result === 'pending' &&
        !this.unscanned &&
        this.lines.every(({ packed, quantity }) => packed === quantity)
      ) {
        this.result = 'complete';
      }
    }
    const { number, lines, result, last, issue, unscanned, scanner, meta } = this;
    return {
      number,
      lines,
      result,
      last,
      issue,
      unscanned,
      display: meta.display,
      active: scanner.active,
      laser: scanner.fan.subarray(0, scanner.laserCount * 6),
    };
  }
}

export function initialize(runtime) {
  runtime.orderPicking = new OrderPicking(runtime);
}
export function reset(runtime) {
  runtime.orderPicking.reset();
}
export function resetMotion(runtime) {
  runtime.orderPicking.scanner.reset();
}
export function snapshot(runtime) {
  return { supermarket: runtime.orderPicking.snapshot(runtime) };
}
export function dispose(runtime) {
  runtime.orderPicking?.scanner.dispose();
}

export function transfer({ orderPicking: before }, { orderPicking: after }) {
  for (const key of ['number', 'signature', 'result', 'issue', 'last', 'unscanned', 'lines'])
    after[key] = structuredClone(before[key]);
  for (const [serial, unit] of after.units) {
    const { scanned, packed, since } = before.units.get(serial);
    Object.assign(unit, { scanned, packed, since });
  }
}

export function bind(meta, indices, tools, scoped) {
  const refs = meta.bindings.supermarket;
  refs.fingers = tools.flatMap((tool) => scoped(tool.profile.bindings.supermarket.fingers, tool.id));
}
