import { msg } from '../locales/index.js';

const complete = (values) => values?.length === 20 && values.every(Number.isFinite);

export function handFeedback(snapshot, side) {
  const [angles, efforts, error] = snapshot.hands?.[side] ?? [];
  if (error || !complete(angles)) return [undefined, undefined, error || msg.robot.noHand + ' · ' + side];
  return [angles, complete(efforts) ? efforts : undefined, ''];
}

export function initialHandAngles(snapshot, side) {
  const [angles, , error] = handFeedback(snapshot, side);
  if (error) throw Error(error);
  return angles;
}
