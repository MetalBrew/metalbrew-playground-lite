import numpy as np


def soften_peaks(positions, names, fps, loop):
    q = positions[:-1] if loop else positions
    window = np.pad(q, ((1, 1), (0, 0)), mode="wrap") if loop else q
    peaks = np.max(np.abs(np.diff(window, n=2, axis=0)), axis=0)
    limits = np.array(
        [4.5 if name.startswith(("head_", "waist_")) else 12.0 for name in names]
    )
    target = np.minimum(0.72 * peaks.max(), limits / fps**2)
    active = peaks > target
    values = q[:, active]
    bound = target[active]
    if not loop:
        distance = 0.5 * np.arange(len(q))[:, None] ** 2 * bound
        lower = np.maximum(values[0] - distance, values[-1] - distance[::-1])
        upper = np.minimum(values[0] + distance, values[-1] + distance[::-1])
        np.clip(values, lower, upper, out=values)
    for _ in range(320):
        if loop:
            delta = (
                np.roll(values, 1, axis=0) + np.roll(values, -1, axis=0) - 2 * values
            )
        else:
            delta = np.diff(values, n=2, axis=0)
        excess = delta - np.clip(delta, -bound, bound)
        if np.all(np.abs(excess) <= bound * 0.005):
            break
        if loop:
            values += 0.45 * excess
        else:
            values[1:-1] += 0.45 * excess
            np.clip(values, lower, upper, out=values)
    q[:, active] = values
    if loop:
        positions[-1] = positions[0]
    return positions


def gentle(choreography):
    def generate(robot, fps=100):
        motion = choreography(robot, fps)
        soften_peaks(motion["joint_pos"], robot["joint_names"], fps, motion["loop"])
        return motion

    return generate
