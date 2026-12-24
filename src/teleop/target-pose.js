export function writeTarget(matrix, pose) {
  for (let row = 0; row < 3; row++)
    for (let column = 0; column < 4; column++) pose[row][column] = matrix.elements[column * 4 + row];
  return pose;
}
