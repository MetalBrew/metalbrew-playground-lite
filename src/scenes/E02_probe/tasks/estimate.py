"""Pivot, register the first lap, refine optical pose and check unused views and the second lap."""

import cv2 as cv
import numpy as np
from scipy.optimize import least_squares

SITES = (
    np.array([[-92, 72], [92, 72], [92, 0], [92, -72], [-92, -72], [-92, 0]]) * 0.001
)
TAGS = {20: (-52, 41), 21: (52, 41), 22: (-52, -41), 23: (52, -41)}


def solve(views, touches, edge=0.056, seat_z=-0.0009289322, pitch=(184, 144)):
    if len(touches) != 21 or len(views) < 12:
        raise ValueError("Need 12+ views, 9 pivots and 2 clockwise laps of 6")
    T = np.asarray(touches)
    A = np.hstack((np.vstack(T[:9, :3, :3]), -np.tile(np.eye(3), (9, 1))))
    if np.linalg.cond(A) > 100:
        raise ValueError("Tilt the probe in both directions")
    x = np.linalg.lstsq(A, -T[:9, :3, 3].ravel(), rcond=None)[0]
    actual = (T @ np.r_[x[:3], 1])[:, :3]

    def mm(v):
        return (np.linalg.norm(v, axis=-1) * 1000).tolist()

    scale = np.asarray(pitch) / [184, 144]
    plane = np.c_[SITES * scale, np.full(6, seat_z)]

    def register(a, b):
        u, _, vt = np.linalg.svd((b - b.mean(0)).T @ (a - a.mean(0)))
        R = u @ np.diag([1, 1, np.linalg.det(u @ vt)]) @ vt
        H = np.eye(4)
        H[:3, :3] = R
        H[:3, 3] = b.mean(0) - R @ a.mean(0)
        return H

    B = register(plane, actual[9:15])

    def predict(H):
        return plane @ H[:3, :3].T + H[:3, 3]

    square = edge / 2 * np.array([[-1, 1, 0], [1, 1, 0], [1, -1, 0], [-1, -1, 0]])
    Ps = []
    Us = []
    Gs = []
    Ks = []
    test = []
    for i, (g, k, markers) in enumerate(views):
        if len(markers) < 2:
            raise ValueError("Need two board tags")
        for key, u in markers.items():
            Ps.append(square + np.r_[np.asarray(TAGS[int(key)]) * scale, 0] * 0.001)
            Us.append(u)
            Gs.append(g)
            Ks.append(k)
            test.append(i % 4 == 3)
    P = np.concatenate(Ps)
    U = np.concatenate(Us)
    G, K, hold = [np.repeat(a, 4, axis=0) for a in (Gs, Ks, test)]
    C = np.linalg.inv(G) @ B
    nominal = (C @ np.c_[P, np.ones(len(P))][..., None])[:, :3, 0]

    def camera(v):
        H = np.eye(4)
        H[:3, :3] = cv.Rodrigues(v[:3])[0]
        H[:3, 3] = v[3:]
        return H

    def project(p, k):
        uv = (k @ p[..., None])[:, :, 0]
        if (uv[:, 2] <= 0).any():
            raise ValueError("Board behind camera")
        return uv[:, :2] / uv[:, 2:]

    def fit(fn):
        # Bound local pose updates so intermediate iterates stay near the fixture.
        limit = np.array([0.3] * 3 + [0.05] * 3)
        res = least_squares(
            lambda v: fn(v).ravel(),
            np.zeros(6),
            loss="soft_l1",
            bounds=(-limit, limit),
            x_scale="jac",
        )
        if not res.success or np.linalg.cond(res.jac) > 1e5:
            raise ValueError("Check board views")
        return camera(res.x)

    def correction(H):
        return project((nominal - H[:3, 3]) @ H[:3, :3], K) - U

    X = fit(lambda v: correction(camera(v))[~hold])

    # Estimate a fresh board pose from held-out images only, starting at the fixture origin.
    def heldout(H):
        inv = np.linalg.inv(G[hold] @ H) @ B

        def board(v):
            Z = inv @ camera(v)
            points = (Z @ np.c_[P[hold], np.ones(hold.sum())][..., None])[:, :3, 0]
            return project(points, K[hold]) - U[hold]

        return B @ fit(board)

    vision = heldout(X)
    before = heldout(np.eye(4))

    def stats(H, mask=hold):
        return np.percentile(
            np.linalg.norm(correction(H)[mask], axis=1), [50, 95]
        ).tolist()

    return {
        "n": len(views),
        "wrist_tip_m": x[:3].tolist(),
        "pivot_mm": mm(actual[:9] - x[3:]),
        "base_from_board": B.tolist(),
        "nominal_from_optical": X.tolist(),
        "fit_mm": mm(predict(B) - actual[9:15]),
        "repeat_mm": mm(actual[9:15] - actual[15:]),
        "touch_test_mm": mm(predict(B) - actual[15:]),
        "train_px": stats(X, ~hold),
        "vision_before_mm": mm(predict(before) - actual[15:]),
        "vision_test_mm": mm(predict(vision) - actual[15:]),
        "test_before_px": stats(np.eye(4)),
        "test_after_px": stats(X),
    }
