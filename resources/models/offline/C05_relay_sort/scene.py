from pathlib import Path

import mujoco as mj

from playground_lite.src.scenes.shared.build.automation import Workcell, box, mesh, tag
from playground_lite.src.scenes.shared.build.worktable import add_worktable

HERE = Path(__file__).resolve().parent


def create():
    s = mj.MjSpec()
    add_worktable(s, "light_gray")
    w = s.worldbody
    b = w.add_body(name="station", mocap=True, pos=(0.31, 0, 0.74))
    colors = [(0.98, 0.35, 0.055), (0.04, 0.64, 0.92), (0.40, 0.77, 0.25)]
    box(
        b, "pallet", (0, 0, 0.005), (0.346, 0.68, 0.010), (0.12, 0.16, 0.19), solid=True
    )
    for row, y in enumerate([-0.265, 0, 0.265]):
        for j, x in enumerate([-0.09, 0, 0.09]):
            n = f"{row}_{j}"
            c = (
                (0.37, 0.43, 0.46)
                if row == 0
                else (0.67, 0.53, 0.32)
                if row == 1
                else colors[j]
            )
            mesh(HERE, s, b, "nest" + n, "nest", (x, y, 0.002), (0.22, 0.28, 0.32))
            for sign in [-1, 1]:
                g = box(
                    b,
                    "rail" + n + str(sign),
                    (x, y + sign * 0.041, 0.014),
                    (0.082, 0.006, 0.008),
                    (0.24, 0.29, 0.33),
                    solid=True,
                )
                g.group = 3
                box(
                    b,
                    "stripe" + n + str(sign),
                    (x, y + sign * 0.033, 0.0102),
                    (0.063, 0.003, 0.0004),
                    c,
                )
            box(
                b,
                "pad" + n,
                (x, y, 0.01007),
                (0.078, 0.061, 0.00014),
                (0.32, 0.37, 0.39),
            )
    for j, y in enumerate([-0.132, 0.132]):
        for x in [-0.136, 0.136]:
            box(
                b,
                f"line{j}_{x}",
                (x, y, 0.0101),
                (0.003, 0.125, 0.0002),
                (0.37, 0.49, 0.51),
            )
        tag(b, 10 + j, 0, y, 0.010)
    names = ["amber", "blue", "green"]
    for j, (n, c) in enumerate(zip(names, colors)):
        p = w.add_body(name=n, pos=(0.22 + (j + 1) % 3 * 0.09, -0.265, 0.7701))
        p.add_freejoint(name=n)
        box(p, n, (0, 0, 0), (0.036, 0.036, 0.040), c, 0.095, True).group = 3
        mesh(HERE, s, p, n + "_body", n, (0, 0, -0.02), c)
    return Workcell(s, names, (0.31, 0, 0.77, 0.79))
