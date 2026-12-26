import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { motion } from '../ui/lite-motion.js';

// Keep the camera away from the pole, where the azimuth would flip.
const travel = 0.12;
const pole = 0.01;

export class SceneOrbitControls extends OrbitControls {
  touchStart = new THREE.Vector4();
  touchEnd = new THREE.Vector4();
  touchPivot = new THREE.Vector3();
  touchPan = new THREE.Vector3();

  constructor(camera, canvas) {
    super(camera);
    const down = this._onPointerDown,
      move = this._onPointerMove,
      up = this._onPointerUp;
    this._onPointerDown = (event) => {
      if (!this._pointers.length) {
        this.pointerType = event.pointerType;
        this.rebound = null;
      }
      if (event.pointerType === this.pointerType) down(event);
    };
    this._onPointerMove = (event) => {
      if (this._isTrackingPointer(event)) move(event);
    };
    this._onPointerUp = (event) => {
      if (!this._isTrackingPointer(event)) return;
      up(event);
      if (this.pitchActive) this.dispatchEvent({ type: 'change' });
    };
    this.connect(canvas);
  }

  dragPitch(angle, delta) {
    const next = angle + delta;
    const edge = THREE.MathUtils.clamp(next, this.minPolarAngle, this.maxPolarAngle);
    if (motion.reduced()) return edge;
    if (next === edge) return next;
    this.pitchActive = true;
    this.rebound = null;
    if (delta * (next - edge) <= 0) return next;
    const direction = Math.sign(delta);
    const range = Math.min(travel, direction < 0 ? edge - pole : Math.PI - pole - edge);
    if (range <= 0) return edge;
    const over = Math.max(0, direction * (angle - edge));
    const pull = Math.abs(next - edge) - over;
    // Integrate only the part past the edge. Reversing never has to undo accumulated pull.
    return edge + direction * (range - (range - over) * Math.exp((-0.55 * pull) / range));
  }

  _rotateUp(angle) {
    if (!this._pointers.length || !this.enableDamping) return super._rotateUp(angle);
    const pitch = this.getPolarAngle();
    let pending = this._sphericalDelta.phi;
    if ((pitch < this.minPolarAngle || pitch > this.maxPolarAngle) && pending * angle > 0) pending = 0;
    this._sphericalDelta.phi = this.dragPitch(pitch + pending, -angle) - pitch;
  }

  update(deltaTime) {
    if (!this.pitchActive) return super.update(deltaTime);
    const min = this.minPolarAngle,
      max = this.maxPolarAngle;
    const held = this._pointers.length >= (this.pointerType === 'touch' ? 2 : 1);
    const angle = this.getPolarAngle();
    const edge = THREE.MathUtils.clamp(angle, min, max);
    if (!this.enableDamping || motion.reduced()) {
      this.pitchActive = false;
      this.rebound = null;
      return super.update(deltaTime);
    }
    let lower = Math.max(pole, min - travel),
      upper = Math.min(Math.PI - pole, max + travel);
    const target = angle + this._sphericalDelta.phi;
    if (held) this.rebound = null;
    else if (angle !== edge && (angle - edge) * (target - edge) >= 0) {
      const now = performance.now();
      this.rebound ??= { start: now, offset: angle - edge };
      const phase = (22 * (now - this.rebound.start)) / 1000;
      const offset = this.rebound.offset * (1 + phase) * Math.exp(-phase);
      this._sphericalDelta.phi = 0;
      if (Math.abs(offset) < 0.00001) {
        this.rebound = null;
        this.pitchActive = false;
        return super.update(deltaTime);
      }
      lower = upper = edge + offset;
    } else if (angle === edge && target >= min && target <= max) {
      this.pitchActive = false;
    }
    this.minPolarAngle = lower;
    this.maxPolarAngle = upper;
    try {
      return super.update(deltaTime);
    } finally {
      this.minPolarAngle = min;
      this.maxPolarAngle = max;
    }
  }

  _handleTouchMovePan(event) {
    const { screenSpacePanning, panSpeed } = this;
    this.screenSpacePanning = true;
    this.panSpeed /= this.object.zoom;
    super._handleTouchMovePan(event);
    this.panSpeed = panSpeed;
    this.screenSpacePanning = screenSpacePanning;
  }

  _handleTouchStartDollyPan(event) {
    const { z, w } = this._readTouchPair(event, this.touchStart);
    const angleFromHorizontal = Math.atan2(Math.abs(w), Math.abs(z));
    this.touchGesture =
      this.enableRotate && Math.abs(z) >= 18 && angleFromHorizontal <= Math.PI / 3 ? null : 'navigate';
    this.touchFirstMove = null;
    this._panOffset.set(0, 0, 0);
    this._sphericalDelta.set(0, 0, 0);
  }

  _handleTouchMoveDollyPan(event) {
    const camera = this.object;
    const start = this.touchStart,
      end = this._readTouchPair(event, this.touchEnd);
    if (!this.touchGesture) {
      this.touchGesture = this._classifyTouchGesture(start, end, event.timeStamp);
      if (!this.touchGesture) return;
    }
    if (this.touchGesture === 'pitch') {
      const angle = this.getPolarAngle();
      const delta = THREE.MathUtils.degToRad((start.y - end.y) * 0.4 * this.rotateSpeed);
      const pitch = this.dragPitch(angle, delta);
      const offset = camera.position.sub(this.target);
      const right = this.touchPan.crossVectors(camera.up, offset).normalize();
      offset.applyAxisAngle(right, pitch - angle).add(this.target);
      start.copy(end);
      return;
    }
    const startSpan = Math.hypot(start.z, start.w),
      endSpan = Math.hypot(end.z, end.w);
    const twist =
      this.enableRotate && Math.min(startSpan, endSpan) >= 18
        ? Math.atan2(start.z * end.w - start.w * end.z, start.z * end.z + start.w * end.w) * this.rotateSpeed
        : 0;
    const distance = this.getDistance();
    const scale =
      this.enableZoom && startSpan > 0 && endSpan > 0
        ? this._clampDistance(distance * Math.pow(startSpan / endSpan, this.zoomSpeed)) / distance
        : 1;
    const bounds = this.domElement.getBoundingClientRect();
    const left = bounds.left + window.scrollX,
      top = bounds.top + window.scrollY;
    camera.updateMatrixWorld();
    const depth = this.touchPivot.copy(this.target).project(camera).z;
    const pivot = this.touchPivot
      .set(((start.x - left) / bounds.width) * 2 - 1, 1 - ((start.y - top) / bounds.height) * 2, depth)
      .unproject(camera);
    const pan = this.touchPan.set(0, 0, 0);
    if (this.enablePan) {
      pan
        .set(((end.x - left) / bounds.width) * 2 - 1, 1 - ((end.y - top) / bounds.height) * 2, depth)
        .unproject(camera)
        .sub(pivot)
        .multiplyScalar(-this.panSpeed);
    }
    camera.position.add(pan).sub(pivot).multiplyScalar(scale).applyAxisAngle(camera.up, twist).add(pivot);
    this.target.add(pan).sub(pivot).multiplyScalar(scale).applyAxisAngle(camera.up, twist).add(pivot);
    start.copy(end);
  }

  _classifyTouchGesture(start, end, time) {
    const dx = end.x - start.x,
      dy = end.y - start.y;
    const spanX = (end.z - start.z) / 2,
      spanY = (end.w - start.w) / 2;
    const ax = dx + spanX,
      ay = dy + spanY;
    const bx = dx - spanX,
      by = dy - spanY;
    const movedA = Math.hypot(ax, ay) >= 5,
      movedB = Math.hypot(bx, by) >= 5;
    if (!movedA && !movedB) return null;
    if ((movedA && Math.abs(ax) >= Math.abs(ay)) || (movedB && Math.abs(bx) >= Math.abs(by)))
      return 'navigate';
    if (movedA && movedB) {
      return ay * by > 0 && Math.abs(dy) >= 1.5 * Math.hypot(spanX, spanY) ? 'pitch' : 'navigate';
    }
    this.touchFirstMove ??= time;
    return time - this.touchFirstMove < 65 ? null : 'navigate';
  }

  _readTouchPair(event, pair) {
    const other = this._getSecondPointerPosition(event);
    const dx = event.pageX - other.x,
      dy = event.pageY - other.y;
    const direction = event.pointerId === this._pointers[0] ? 1 : -1;
    return pair.set(other.x + dx / 2, other.y + dy / 2, dx * direction, dy * direction);
  }
}
