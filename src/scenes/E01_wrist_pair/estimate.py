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
    y = np.median(initial, axis=0)
    seed = np.r_[cv.Rodrigues(y[:3, :3])[0].ravel(), y[:3, 3]]
    pts = np.c_[P, np.ones(4)].T

    def errors(v, mask):
        M = np.linalg.inv(G[mask] @ transform(v[:6])) @ transform(v[6:])
        uv = K[mask] @ M[:, :3] @ pts
        if (uv[:, 2] <= 0).any():
            raise ValueError("Tag behind camera")
        return (uv[:, :2] / uv[:, 2:]).transpose(0, 2, 1) - U[mask]

    def optimize(z, free):
        def cost(x):
            return errors(x if free else np.r_[np.zeros(6), x], fit).ravel()

        res = least_squares(cost, z, loss="soft_l1", max_nfev=100)
        if not res.success or np.linalg.cond(res.jac) > 1e5:
            raise ValueError("Vary distance and rotate about two axes")
        return res.x

    base = np.r_[np.zeros(6), optimize(seed, False)]
    result = optimize(base, True)

    def stats(x, mask):
        return np.percentile(np.linalg.norm(errors(x, mask), axis=2), [50, 95]).tolist()

    return {
        "n": len(G),
        "nominal_from_optical": transform(result[:6]).tolist(),
        "base_from_target": transform(result[6:]).tolist(),
        "train_px": stats(result, fit),
        "test_before_px": stats(base, ~fit),
        "test_after_px": stats(result, ~fit),
    }
