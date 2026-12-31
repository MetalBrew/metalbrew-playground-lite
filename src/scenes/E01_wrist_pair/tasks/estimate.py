"""Jointly fit one moving optical frame and one stationary target. Metres, radians."""

import cv2 as cv
import numpy as np
from scipy.optimize import least_squares


def transform(v):
    a = np.eye(4)
    a[:3, :3] = cv.Rodrigues(v[:3])[0]
    a[:3, 3] = v[3:]
    return a


def solve(samples, edge=0.060):
    if len(samples) < 15 or not 0 < edge < 1:
        raise ValueError("Need 15+ views and a measured black edge in metres")
    G, K, U = map(np.asarray, zip(*samples))
    fit = np.arange(len(G)) % 5 != 4
    P = np.array([[-1, 1, 0], [1, 1, 0], [1, -1, 0], [-1, -1, 0]]) * (edge / 2)
    initial = []
    for g, k, u in zip(G[fit], K[fit], U[fit]):
        ok, r, t = cv.solvePnP(
            P, u.astype(float), k, None, flags=cv.SOLVEPNP_IPPE_SQUARE
        )
        if ok and t[2, 0] > 0:
            initial.append(g @ transform(np.r_[r.ravel(), t.ravel()]))
    if not initial:
        raise ValueError("No valid PnP initialisation")
    poses = np.asarray(initial)
    seed = poses[
        np.argmin(np.linalg.norm(poses - np.median(poses, axis=0), axis=(1, 2)))
    ]
    pts = np.c_[P, np.ones(4)].T
    relative = np.linalg.inv(G) @ seed

    def errors(v, mask):
        M = relative[mask] @ transform(v[-6:])
        if len(v) == 12:
            M = np.linalg.inv(transform(v[:6])) @ M
        uv = K[mask] @ M[:, :3] @ pts
        if (uv[:, 2] <= 0).any():
            raise ValueError("Tag behind camera")
        return (uv[:, :2] / uv[:, 2:]).transpose(0, 2, 1) - U[mask]

    def optimize(z):
        res = least_squares(
            lambda x: errors(x, fit).ravel(),
            z,
            loss="soft_l1",
            x_scale="jac",
        )
        if not res.success or np.linalg.cond(res.jac) > 1e5:
            raise ValueError("Vary distance and rotate about two axes")
        return res.x

    base = np.r_[np.zeros(6), optimize(np.zeros(6))]
    result = optimize(base)
    target = seed @ transform(result[6:])

    def stats(x, mask):
        return np.percentile(np.linalg.norm(errors(x, mask), axis=2), [50, 95]).tolist()

    return {
        "n": len(G),
        "nominal_from_optical": transform(result[:6]).tolist(),
        "base_from_target": target.tolist(),
        "train_px": stats(result, fit),
        "test_before_px": stats(base, ~fit),
        "test_after_px": stats(result, ~fit),
    }
