export const referenceHorizontalFov = 62;
export const referenceFocalLength = .5 / Math.tan(referenceHorizontalFov / 2 * (Math.PI / 180));

export const horizontalFov = (focalLength) => 360 / Math.PI * Math.atan(.5 / focalLength);
