import numpy as np
from metalbrew_playground.geometry import Pose, rotation_error, rotation_vector
from metalbrew_playground.manipulation.planner import rz, turn
from metalbrew_playground.manipulation.vision import frame

SLOTS = np.array(
    [
        [-0.0548404, -0.1124855],
        [-0.0452701, 0.0007709],
        [-0.0534396, 0.1207669],
        [0.0553063, 0.0796065],
        [0.0578874, -0.0889006],
    ]
)
FEED = np.array(
    [(0.21, -0.275), (0.347, -0.267), (0.251, 0.303), (0.386, 0.303), (0.302, -0.416)]
)


def board_pose(marks):
    if 14 in marks and 15 in marks:
        return frame(marks, 14, 15, -0.139, 0.216)
    for anchor, y in ((14, -0.108), (15, 0.108)):
        if anchor in marks:
            point, yaw = marks[anchor]
            return point - rz(yaw)[:2, :2] @ [-0.139, y], yaw
    raise ValueError("missing board datum")


def slot_centers(board, yaw):
    rotation = rz(yaw)[:2, :2]
    return [(board + rotation @ p, yaw) for p in SLOTS]


def return_positions(pieces, board, yaw):
    to_board = rz(-yaw)[:2, :2]
    return [
        (FEED[i], 0.0)
        if np.all(abs(to_board @ (p[0] - board)) < [0.18, 0.238])
        else p
        for i, p in enumerate(pieces)
    ]


def symmetric_yaw(j, angle):
    if j == 0:
        return 0.0
    period = 2 * np.pi / (1, 3, 4, 2, 2)[j]
    return (angle + period / 2) % period - period / 2


def grasp_offsets(j):
    return np.deg2rad(np.array([0, 15, -15, 30, -30, 45, -45]) + (18 if j == 1 else 0))


def approach_candidates(s, pose):
    # A short, round knob permits a more vertical approach near the torso.
    # The held tag still measures the full rotation for insertion.
    axis = pose.rotation[:, 2]
    yaw = np.arctan2(axis[1], axis[0]) - (1 - 2 * s) * np.pi / 2
    upright = turn(s, yaw)
    tilt = rotation_error(upright, pose.rotation)
    if np.linalg.norm(tilt) < 0.035:
        yield pose
        return
    for scale in (1, 0.5, 0):
        R = rotation_vector(scale * tilt) @ upright

        yield Pose(pose.position, R)


def is_seated(tag, j, target, z):
    normal = tag.rotation[:, 2]
    base = tag.position - normal * 0.06771
    angle = np.arctan2(tag.rotation[1, 0], tag.rotation[0, 0])
    return (
        np.linalg.norm(base[:2] - target[0]) < 0.0045
        and abs(base[2] - (z - 0.0654)) < 0.002
        and normal[2] > np.cos(np.deg2rad(3))
        and abs(symmetric_yaw(j, angle - target[1])) < np.deg2rad(5)
    )


GEOMETRY = {
    "board": [{"center": [0, 0, 0.746], "size": [0.31, 0.34, 0.012]}],
    "piece": [{"center": [0, 0, 0.787], "size": [0.022, 0.022, 0.041]}],
}
