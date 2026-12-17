import numpy as np
from metalbrew_playground.manipulation.planner import rz


def tray_frame(marks, index):
    pairs = [
        ([x, y], marks[j + index][0])
        for j, x, y in [
            (12, 0.077, -0.058),
            (16, 0.077, 0.058),
            (20, -0.077, -0.058),
            (22, -0.077, 0.058),
        ]
        if j + index in marks
    ]
    if len(pairs) < 2:
        raise ValueError("tray obscured")
    local, seen = np.transpose(pairs, (1, 0, 2))
    origin, center = local.mean(0), seen.mean(0)
    u, v = local - origin, seen - center
    angle = np.arctan2(np.sum(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]), (u * v).sum())
    rotation = rz(angle)[:2, :2]
    if np.max(np.linalg.norm(u @ rotation.T - v, axis=1)) > 0.0015:
        raise ValueError("tray mismatch")
    return center - rotation @ origin, angle


def handle_target(center, yaw):
    return center - rz(yaw)[:2, 0] * 0.145, yaw


def button_rays(view, marks):
    directions = view.rays(np.vstack([marks[18], marks[19]]))
    return view.xyz, directions / np.linalg.norm(directions, axis=1, keepdims=True)


def triangulate_corners(first, second):
    (a, u), (b, v) = first, second
    pts = []
    baseline = b - a
    for x, y in zip(u, v, strict=True):
        l, r = np.linalg.lstsq(np.column_stack((x, -y)), baseline, rcond=None)[0]
        left, right = a + l * x, b + r * y
        if min(l, r) < 0 or np.linalg.norm(left - right) > 0.002:
            raise ValueError("key ray mismatch")
        pts.append((left + right) / 2)

    return np.array(pts)


def button_pose(points):
    # Joint fit to the two printed squares in panel coordinates.
    flat = np.array(
        [
            [x + dx * 0.00768, dy * 0.00768, 0]
            for x in [-0.015, 0.015]
            for dx, dy in [(-1, 1), (1, 1), (1, -1), (-1, -1)]
        ]
    )
    # A single subpixel corner can lock onto the neighbouring white margin.
    valid = np.ones(8, dtype=bool)
    for _ in range(3):
        ref, seen = flat[valid], points[valid]
        origin, offset = seen.mean(0), ref.mean(0)
        U, _, V = np.linalg.svd((seen - origin).T @ (ref - offset))
        basis = U @ np.diag([1, 1, np.linalg.det(U @ V)]) @ V
        center = origin - basis @ offset
        errors = np.linalg.norm(points - center - flat @ basis.T, axis=1) * valid
        if errors.max() < 0.0018:
            break
        valid[errors.argmax()] = False
    else:
        raise ValueError("key geometry")
    # The gripper presses along -Z of the tag, with its Y along -X.
    tool = basis[:, [2, 0, 1]] * [-1, -1, 1]
    if tool[0, 0] < 0.88 or tool[2, 2] < 0.88:
        raise ValueError("key outside approach cone")

    return center + tool[:, 0] * 0.00425, tool


GEOMETRY = {
    "cup": [
        {"center": [0.145, 0, 0.792], "size": [0.074, 0.074, 0.08]},
        {"center": [0, 0, 0.804], "size": [0.036, 0.036, 0.056]},
    ],
    "dock": [{"center": [0, 0, 0.746], "size": [0.216, 0.184, 0.012]}],
    "key": [{"center": [0, 0, 0], "radius": 0.009}],
    "outlet": [{"center": [0, 0, 0.98], "size": [0.044, 0.044, 0.048]}],
    "shoulder": 0.021,
}
