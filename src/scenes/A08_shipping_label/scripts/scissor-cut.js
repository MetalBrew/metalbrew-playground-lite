import { Quaternion, Vector3 } from 'three';
import { cutStationInSector } from './paper-cut.js';

const closeAngle = Math.PI / 90,
  openAngle = Math.PI / 36;
const center = new Vector3(),
  point = new Vector3();
const inverse = new Quaternion();

export class ScissorCut {
  constructor(meta) {
    const [[heel, tip], [moving]] = meta.scissorEdges;
    this.sector = {
      heel: heel[1],
      tip: tip[1],
      edge: heel[0],
      moving: moving[0] / Math.cos(closeAngle),
      slope: Math.tan(closeAngle),
      plane: (heel[2] + moving[2]) * 0.5,
    };
    this.vertices = new Float64Array(0);
    this.reset();
  }

  reset() {
    this.armed = false;
  }

  step(paper, angle, position, rotation) {
    if (angle >= openAngle) this.armed = true;
    if (!this.armed || angle > closeAngle) return;
    this.armed = false;

    const { heel, tip, edge, plane } = this.sector;
    center
      .set(edge, (heel + tip) * 0.5, plane)
      .applyQuaternion(rotation)
      .add(position);
    inverse.copy(rotation).conjugate();
    const sections = new Map();
    for (const piece of paper.pieces.values()) {
      const { nodes, offsets } = piece;
      const padding = (tip - heel) * 0.5 + nodes[0].halfWidth + 0.006;
      if (!nodes.some((n) => n.p.distanceToSquared(center) < padding ** 2)) continue;
      if (this.vertices.length < piece.positions.length)
        this.vertices = new Float64Array(piece.positions.length);
      const height = paper.sep * (piece.printed ? 0.5 : -0.5);
      let i = 0;
      for (const n of nodes)
        for (const u of offsets) {
          point
            .copy(n.p)
            .addScaledVector(n.normal, height)
            .addScaledVector(n.width, u)
            .sub(position)
            .applyQuaternion(inverse)
            .toArray(this.vertices, i);
          i += 3;
        }
      const s = cutStationInSector(piece, paper.spec.size, this.vertices, this.sector, paper.radius);
      if (s !== null) sections.set(piece, s);
    }
    paper.cutSections(sections);
  }
}
