import json
from pathlib import Path

import mujoco as mj
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.optimize import least_squares

from ...shared.build.robot.scene import RobotScene


def unit(x):
    return x / np.linalg.norm(x)


def trajectory():
    strokes = []

    def stroke(*p):
        a = np.array(p).reshape(-1, 3)
        t = np.r_[0, np.cumsum(np.linalg.norm(np.diff(a[:, :2], axis=0), axis=1))]
        count = round(6 + t[-1] * scale * 0.041)
        u = np.linspace(0, 1, count)
        x, y, w = PchipInterpolator(t, a)(t[-1] * (u - 0.09 * np.sin(2 * np.pi * u))).T
        strokes.append(
            np.column_stack(
                [ox + (x - y * 0.145) * scale, oy + y * scale, w * scale * 1.11]
            )
        )

    scale = 5.3
    for ox, oy, num in [(215, 70, 2), (600, 51, 0), (973, 80, 2), (1310, 45, 7)]:
        if num == 2:
            stroke(10, 35, 1, 12, 26, 11, 37, 9, 13, 55, 19, 16, 51, 39, 12, 14, 82, 8, 7, 92, 12, 32, 83, 9, 56, 80, 15, 73, 84, 1)
        elif num == 0:
            stroke(44, 15, 3, 38, 8, 10, 17, 27, 14, 9, 67, 13, 20, 89, 10, 45, 80, 12, 58, 43, 16, 54, 17, 15, 38, 10, 7, 23, 23, 1)
        else:
            stroke(3, 14, 2, 13, 21, 12, 58, 10, 12, 69, 12, 14, 65, 21, 13, 43, 53, 10, 27, 88, 16, 16, 103, 1)
            stroke(10, 60, 1, 28, 56, 8, 57, 53, 3)
    scale = 3.95
    ox, oy = 158, 662
    stroke(16, 16, 1, 25, 18, 10, 66, 8, 12, 77, 11, 2)
    stroke(1, 43, 2, 13, 44, 10, 78, 34, 12, 96, 37, 1)
    stroke(39, 43, 4, 41, 50, 12, 31, 75, 9, 16, 89, 6, -2, 96, 1)
    stroke(61, 39, 5, 64, 45, 11, 61, 77, 9, 67, 87, 12, 91, 84, 15, 96, 60, 1)
    ox, oy = 536, 653
    stroke(21, 13, 2, 26, 22, 11, 25, 68, 10, 24, 74, 2)
    stroke(26, 19, 3, 61, 10, 9, 79, 10, 14, 77, 23, 11, 74, 63, 11, 71, 71, 3)
    stroke(27, 42, 2, 39, 42, 8, 69, 35, 5)
    stroke(25, 67, 6, 62, 61, 9, 78, 62, 7)
    stroke(0, 96, 2, 12, 97, 10, 81, 88, 13, 105, 92, 1)
    ox, oy = 922, 684
    stroke(13, 32, 1, 7, 50, 8, 4, 51, 1)
    stroke(21, 3, 4, 25, 11, 10, 23, 90, 8, 22, 98, 1)
    stroke(31, 28, 1, 41, 36, 8)
    stroke(42, 30, 2, 49, 30, 7, 80, 24, 8, 84, 28, 9, 82, 54, 6)
    stroke(34, 59, 3, 41, 60, 7, 93, 52, 9, 99, 55, 1)
    stroke(59, 2, 4, 64, 10, 10, 59, 60, 8, 51, 76, 6, 31, 95, 1)
    stroke(63, 58, 2, 81, 79, 10, 94, 89, 14, 113, 86, 1)
    ox, oy = 1304, 661
    stroke(20, 26, 3, 48, 18, 6, 78, 5, 11, 85, 9, 2)
    stroke(20, 24, 5, 23, 30, 8, 17, 52, 10, 34, 48, 6, 90, 41, 9)
    stroke(54, 23, 3, 58, 30, 10, 57, 89, 10, 51, 108, 12, 29, 85, 1)
    stroke(34, 60, 9, 29, 69, 8, -8, 93, 1)
    stroke(70, 59, 1, 86, 74, 10, 98, 86, 15, 119, 89, 1)
    path = []
    for segment in strokes:
        if path:
            a, b = path[-1], segment[0]
            for t in np.linspace(
                0, 1, round(9 + np.linalg.norm(b[:2] - a[:2]) * 0.023)
            )[1:-1]:
                x, y, w = a + (b - a) * (t * t * (3 - 2 * t))
                path.append([x, y, -23 * np.sin(np.pi * t) ** 2])
        path.extend(segment)
    return path


def generate():
    scene = RobotScene(grippers=False, environment=mj.MjSpec(), object_names=[])
    m, d = scene.model, scene.data
    B = m.jnt_bodyid[9]
    r = np.array([0.1595, 0.025, 0.0011])
    az = unit([0.0999, 0.0233, 0.9947])
    prev = np.r_[0, -0.421, -0.411, 0.063, 0.589, 0.556, 0.321, -0.339]
    Q = np.r_[0, 3:10]
    frames = []

    def solvepen(goal):
        nonlocal prev
        yaw = np.clip((goal[1] + 0.13) * 1.85, 0, 0.8)

        def loss(q):
            d.qpos[Q] = q
            mj.mj_kinematics(m, d)
            R = d.xmat[B].reshape(3, 3)
            brush = R @ az
            return np.r_[
                d.xpos[B] + R @ r - 0.207 * brush - goal,
                0.021 * (brush - unit([-0.15, -0.12, 1])),
                0.018 * (q[0] - yaw),
                0.002 * (q[1:] - [-0.42, -0.41, 0.06, 0.59, 0.56, 0.32, -0.34]),
                0.004 * (q - prev),
            ]

        v = least_squares(loss, prev, bounds=m.jnt_range[Q].T, gtol=1e-7)
        prev = v.x
        return v.x

    for x, y, w in trajectory():
        goal = [
            0.488 - (y - 600) * 0.00027,
            (900 - x) * 0.00027,
            0.743 - w * 0.000071 if w > 0 else 0.744 - w * 0.001,
        ]
        q = solvepen(goal)
        frames.append([round(w), *np.rint(q * 10000).astype(int).tolist()])
    out = Path(__file__).parents[1] / "scripts/strokes.json"
    out.write_text(json.dumps(frames, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    generate()
