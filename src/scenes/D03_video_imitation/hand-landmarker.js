import { HandLandmarker } from '@mediapipe/tasks-vision';
import { createWristCrops } from './hand-detector.js';
import { wristIndices } from './hand-skeleton.js';

export async function createHandLandmarker(mirrored, fileset, modelAssetBuffer) {
  const crops = createWristCrops(
    mirrored,
    wristIndices.map(() => new OffscreenCanvas(1, 1)),
  );
  const detector = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer, delegate: 'CPU' },
    runningMode: 'IMAGE',
    numHands: 2,
    minHandDetectionConfidence: 0.45,
    minHandPresenceConfidence: 0.45,
    canvas: new OffscreenCanvas(1, 1),
  });
  return {
    detect: (image, pose) =>
      crops(image, pose, (canvas, side) => {
        const result = detector.detect(canvas);
        return result.landmarks.map((landmarks, i) => ({
          score: pose[wristIndices[side] * 3 + 2],
          handedness: result.handedness[i]?.[0]?.categoryName?.toLowerCase(),
          landmarks,
          worldLandmarks: result.worldLandmarks[i],
        }));
      }),
    dispose: () => detector.close(),
  };
}
