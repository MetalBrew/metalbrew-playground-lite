"""Shape-preserving joint interpolation shared with the motion studio."""

import numpy as np


def interpolate_samples(samples, angles, loop):
    if loop:
        angles[0] = angles[-1] = (angles[0] + angles[-1]) * 0.5
    widths = np.diff(samples)
    rates = np.diff(angles) / widths
    rates = np.pad(rates, 1, mode="wrap" if loop else "constant")
    intervals = np.pad(widths, 1, mode="wrap")
    slopes = np.zeros(len(samples))
    continuous = np.flatnonzero(rates[:-1] * rates[1:] > 0)
    left, right = intervals[continuous], intervals[continuous + 1]
    w1, w2 = 2 * right + left, right + 2 * left
    slopes[continuous] = (w1 + w2) / (
        w1 / rates[continuous] + w2 / rates[continuous + 1]
    )
    time = np.arange(samples[-1] + 1)
    seg = np.minimum(np.searchsorted(samples, time, side="right") - 1, len(widths) - 1)
    u = (time - samples[seg]) / widths[seg]
    v = 1 - u
    return v * v * (
        (1 + 2 * u) * angles[seg] + u * widths[seg] * slopes[seg]
    ) + u * u * ((1 + 2 * v) * angles[seg + 1] - v * widths[seg] * slopes[seg + 1])
