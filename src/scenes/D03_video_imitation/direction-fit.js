export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const difference = (array, a, b) => [
  array[a] - array[b],
  array[a + 1] - array[b + 1],
  array[a + 2] - array[b + 2],
];
export const unit = (vector) => {
  const length = Math.hypot(...vector);
  return length > 1e-6 ? vector.map((value) => value / length) : [0, 0, 0];
};
export const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
export const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a];

function solve(matrix, values) {
  for (let j = 0; j < values.length; j++) {
    for (let i = j + 1; i < values.length; i++) {
      const scale = matrix[i][j] / matrix[j][j];
      for (let k = j + 1; k < values.length; k++) matrix[i][k] -= matrix[j][k] * scale;
      values[i] -= values[j] * scale;
    }
  }
  for (let j = values.length - 1; j >= 0; j--) {
    for (let k = j + 1; k < values.length; k++) values[j] -= matrix[j][k] * values[k];
    values[j] /= matrix[j][j];
  }
  return values;
}

export function fitDirections(data, kinematics, tasks, previous, iterations) {
  if (!tasks.length) return;
  const q = data.qpos,
    stepSize = 1e-4;
  for (let step = 0; step < iterations; step++) {
    kinematics();
    const bases = tasks.map(({ measure }) => measure());
    const gradients = tasks.map(() => []);
    for (let j = 0; j < tasks[0].bounds.length; j++) {
      for (const { bounds } of tasks) q[bounds[j][0]] += stepSize;
      kinematics();
      tasks.forEach(({ measure, bounds }, i) => {
        gradients[i].push(measure().map((value, k) => (value - bases[i][k]) / stepSize));
        q[bounds[j][0]] -= stepSize;
      });
    }
    let largest = 0;
    tasks.forEach(({ bounds, target, continuity, damping, rest }, i) => {
      const gradientsForTask = gradients[i],
        residual = target.map((value, k) => value - bases[i][k]);
      const update = solve(
        gradientsForTask.map((a, j) =>
          gradientsForTask.map((b, k) => dot(a, b) + (j === k ? damping + continuity + (rest?.[j] || 0) : 0)),
        ),
        gradientsForTask.map((slope, j) => {
          const address = bounds[j][0];
          return (
            dot(slope, residual) +
            continuity * (previous[address] - q[address]) -
            (rest?.[j] || 0) * q[address]
          );
        }),
      );
      bounds.forEach(([address, lower, upper], j) => {
        q[address] = clamp(q[address] + clamp(update[j], -0.36, 0.36), lower, upper);
      });
      largest = Math.max(largest, Math.hypot(...update));
    });
    if (largest < 0.002) break;
  }
}
