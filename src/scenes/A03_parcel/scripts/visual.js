export function initialize({ visual }) {
  let offset, angle;
  return ({ status }) => {
    if (Number.isFinite(status?.beltOffset) && offset !== status.beltOffset) {
      offset = status.beltOffset;
      visual.material('conveyor_belt', { offset: [-offset, 0] });
    }
    if (Number.isFinite(status?.beltAngle) && angle !== status.beltAngle) {
      angle = status.beltAngle;
      visual.material('conveyor_turntable', { rotation: angle });
    }
  };
}
