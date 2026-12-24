import { Matrix4, Quaternion, Vector3 } from 'three';
import { writeTarget } from '../teleop/target-pose.js';

export function createGestureTarget(actions) {
  const matrix = new Matrix4(),
    start = new Matrix4();
  const translation = new Vector3(),
    rotation = new Quaternion(),
    scale = new Vector3(1, 1, 1);
  const mapping = new Quaternion(),
    inverseMapping = new Quaternion();
  const startPosition = new Vector3(),
    startRotation = new Quaternion();
  let side = 0;
  return {
    get side() {
      return side;
    },
    setSide(value) {
      side = value;
    },
    update(control, mirrored, positionScale) {
      const target = actions.currentTarget(side);
      if (!target || !actions.canMove()) {
        control.anchor = null;
        return;
      }
      if (!control.anchor) {
        control.anchor = {
          position: control.pose.position.clone(),
          inverse: control.pose.quaternion.clone().invert(),
        };
        start.set(...target.flat());
        startPosition.setFromMatrixPosition(start);
        startRotation.setFromRotationMatrix(start);
        actions.viewRotation(mapping);
        inverseMapping.copy(mapping).invert();
        return;
      }
      translation.copy(control.pose.position).sub(control.anchor.position);
      rotation.copy(control.pose.quaternion).multiply(control.anchor.inverse);
      if (!mirrored) {
        translation.x *= -1;
        rotation.y *= -1;
        rotation.z *= -1;
      }
      translation.z *= -1;
      rotation.x *= -1;
      rotation.y *= -1;
      translation.multiplyScalar(positionScale).applyQuaternion(mapping).add(startPosition);
      rotation.premultiply(mapping).multiply(inverseMapping).multiply(startRotation).normalize();
      matrix.compose(translation, rotation, scale);
      actions.target(
        side,
        writeTarget(
          matrix,
          target.map((row) => row.slice()),
        ),
      );
    },
  };
}
