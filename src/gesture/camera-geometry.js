export const referenceHorizontalFov = 62;
export const referenceFocalLength = 0.5 / Math.tan((referenceHorizontalFov / 2) * (Math.PI / 180));

export const horizontalFov = (focalLength) => (360 / Math.PI) * Math.atan(0.5 / focalLength);
