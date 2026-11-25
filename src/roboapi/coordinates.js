import { Matrix4, Quaternion, Vector3 } from 'three';

const taskFromWorld = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2);
const worldFromTask = taskFromWorld.clone().invert();
const referenceFromFlange = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, 1), new Vector3(1, 0, 0)));
const modelHome = new Vector3(-.13, -.46, .49);
const clampOpen = (value) => Math.max(0, Math.min(1, value));

function referencePose({ position, quaternion }) {
  return { position: new Vector3(...position), quaternion: new Quaternion(...quaternion) };
}

export function createRoboCoordinates({ flangeInReferenceWrist, flangeHome, wristReference }, [open, closed]) {
  const reference = referencePose(wristReference);
  const offset = new Vector3(...flangeInReferenceWrist).applyQuaternion(reference.quaternion).add(reference.position);
  const wristFromFlange = reference.quaternion.multiply(referenceFromFlange);
  const flangeFromWrist = wristFromFlange.clone().invert(), home = new Vector3(...flangeHome);
  const travel = closed - open;
  return {
    fromWrist(position, quaternion, close) {
      const wrist = new Quaternion(...quaternion).normalize();
      const p = offset.clone().applyQuaternion(wrist).add(new Vector3(...position)).sub(home).applyQuaternion(taskFromWorld).add(modelHome);
      const q = taskFromWorld.clone().multiply(wrist).multiply(wristFromFlange).normalize();
      if (q.y < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      return [...p.toArray(), ...q.toArray(), clampOpen((closed - close) / travel)];
    },
    toWrist(row) {
      const quaternion = worldFromTask.clone().multiply(new Quaternion().fromArray(row, 3).normalize()).multiply(flangeFromWrist);
      const position = new Vector3().fromArray(row).sub(modelHome).applyQuaternion(worldFromTask).add(home).sub(offset.clone().applyQuaternion(quaternion));
      const m = new Matrix4().compose(position, quaternion, new Vector3(1, 1, 1)).elements;
      return { position, quaternion, target: [0, 1, 2, 3].map((i) => [m[i], m[i + 4], m[i + 8], m[i + 12]]), close: closed - travel * clampOpen(row[7]) };
    },
  };
}

export function wristCamera(position, quaternion, wristReference, { tilt = -24, offset = [.051, -.023, -.068] } = {}) {
  const reference = referencePose(wristReference), wrist = new Quaternion(...quaternion);
  const origin = reference.position.applyQuaternion(wrist).add(new Vector3(...position));
  const q = wrist.multiply(reference.quaternion);
  const angle = tilt * Math.PI / 180, s = Math.sin(angle), c = Math.cos(angle);
  const orientation = q.clone().multiply(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(-s, 0, -c), new Vector3(-c, 0, s))));
  return { position: new Vector3(...offset).applyQuaternion(q).add(origin), orientation };
}
