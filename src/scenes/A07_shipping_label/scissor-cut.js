import { Quaternion, Vector3 } from 'three';
import { traceCut } from './paper-cut.js';

const z = new Vector3(0, 0, 1);
const a = new Vector3(), b = new Vector3(), center = new Vector3(), previousCenter = new Vector3(), point = new Vector3();
const previousInverse = new Quaternion(), inverse = new Quaternion();

export class ScissorCut {
  constructor(meta) {
    this.edge = new Vector3().fromArray(meta.scissorEdges[0][0]);
    this.moving = meta.scissorEdges[1].map(p => new Vector3().fromArray(p));
    this.heel = this.edge.y;
    this.tip = meta.scissorEdges[0][1][1];
    this.position = new Vector3();
    this.rotation = new Quaternion();
    this.meshes = new WeakMap();
    this.sections = new Map();
    this.reset();
  }

  reset() {
    this.last = 0;
    this.peak = 0;
    this.complete = false;
    this.sections.clear();
  }

  reach(angle) {
    a.copy(this.moving[0]).applyAxisAngle(z, -angle);
    b.copy(this.moving[1]).applyAxisAngle(z, -angle);
    const x = this.edge.x, dx = b.x - a.x;
    if (a.x >= x || Math.abs(dx) < 1e-9 && b.x >= x) return this.heel;
    if (b.x <= x || Math.abs(dx) < 1e-9) return this.tip;
    return Math.max(this.heel, Math.min(this.tip, a.y + (b.y - a.y) * (x - a.x) / dx));
  }

  step(paper, angle, position, rotation, enabled, predicted = false) {
    if (!enabled) { if (this.last) this.reset(); return; }
    const reach = this.reach(angle), previous = this.last || reach;
    if (reach < this.peak - .0015) { this.sections.clear(); this.peak = reach; }
    if (reach > previous) {
      this.peak = Math.max(this.peak, reach);
      this.sweep(paper, angle, position, rotation, previous, reach, predicted);
      this.complete = reach === this.tip;
    }
    this.last = reach;
    this.angle = angle;
    this.position.copy(position);
    this.rotation.copy(rotation);
    if (!predicted) this.finish(paper);
  }

  sweep(paper, angle, position, rotation, previous, reach, predicted) {
    const mid = (previous + reach) * .5;
    center.copy(this.edge).setY(mid).applyQuaternion(rotation).add(position);
    previousCenter.copy(this.edge).setY(mid).applyQuaternion(this.rotation).add(this.position);
    inverse.copy(rotation).conjugate();
    previousInverse.copy(this.rotation).conjugate();
    for (const piece of paper.pieces.values()) {
      const { nodes, offsets } = piece, padding = (reach - previous) * .5 + nodes[0].halfWidth + .016;
      if (!nodes.some(n => n.p.distanceToSquared(center) < padding ** 2 ||
          (predicted ? n.old : n.p).distanceToSquared(previousCenter) < padding ** 2)) continue;
      let mesh = this.meshes.get(piece);
      if (!mesh) {
        mesh = [new Float64Array(piece.positions.length), new Float64Array(piece.positions.length)];
        this.meshes.set(piece, mesh);
      }
      const [before, after] = mesh, height = paper.sep * (piece.printed ? .5 : -.5);
      let movement = 0, i = 0;
      for (const n of nodes) for (const u of offsets) {
        point.copy(predicted ? n.old : n.p).addScaledVector(predicted ? n.oldNormal : n.normal, height)
          .addScaledVector(predicted ? n.oldWidth : n.width, u).sub(this.position).applyQuaternion(previousInverse).toArray(before, i);
        point.copy(n.p).addScaledVector(n.normal, height).addScaledVector(n.width, u)
          .sub(position).applyQuaternion(inverse).toArray(after, i);
        movement = Math.max(movement, Math.abs(before[i] - point.x), Math.abs(before[i + 1] - point.y), Math.abs(before[i + 2] - point.z));
        i += 3;
      }
      const slices = Math.max(1, Math.min(16, Math.ceil(movement / .00018)));
      let from = previous;
      for (let j = 1; j <= slices; j++) {
        const t = j / slices;
        const to = j === slices ? reach : this.reach(this.angle + (angle - this.angle) * t);
        if (to > from) traceCut(this.sections, piece, paper.spec.size, before, after, (j - .5) / slices,
          this.edge.x, from, to, paper.radius);
        from = to;
      }
    }
  }

  finish(paper) {
    if (!this.complete) return;
    this.complete = false;
    paper.cutSections(this.sections);
    this.sections.clear();
  }
}
