"""Joint interpolation and grasp geometry. No control session or device access."""

from dataclasses import dataclass

import numpy as np

from metalbrew_playground.geometry import Pose


@dataclass(frozen=True)
class Transfer:
    part: int
    source: tuple
    goal: tuple
    pickup_z: float
    place_z: float


def above(poses, z):
    return {s: Pose([*p.position[:2], z], p.rotation) for s, p in poses.items()}


def sample_path(path, seconds, dt, speed, uniform=False):
    if not 0.1 <= speed <= 1:
        raise ValueError("speed 0.1 … 1")
    delta = np.max(abs(np.diff(path, axis=0)), axis=1)
    # For tall handles, uniform Cartesian speed avoids lateral impulses
    # where the fastest joint changes along the path.
    if uniform:
        delta = np.full_like(delta, delta.max())
    length = np.cumsum(np.r_[0, np.maximum(delta, 0.012)])
    duration = max(seconds, 1.55 * length[-1] / 3.85) / speed
    count = max(1, int(np.ceil(duration / dt)))
    u = np.arange(1, count + 1) / count
    u = u * u * (3 - 2 * u)
    f = np.interp(u * length[-1], length, np.arange(len(path)))
    i = np.minimum(f.astype(int), len(path) - 2)
    samples = path[i] + (f - i)[:, None] * (path[i + 1] - path[i])
    return samples, u
