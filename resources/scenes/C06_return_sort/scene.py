from pathlib import Path

import mujoco as mj
import numpy as np

from playground_lite.resources.scenes.shared.automation import Workcell, box, mesh, tag
from playground_lite.resources.scenes.shared.worktable import add_worktable

HERE = Path(__file__).resolve().parent

names = ["rotor", "spool", "knob"]
colors = [(0.99, 0.32, 0.038), (0.045, 0.59, 0.96), (0.52, 0.79, 0.13)]
objects = [name + str(i) for name in names for i in range(3)]
lane = [-0.141, 0.094, -0.047, 0.141, -0.094, 0.047]


def create(nut_g=110.0, radius_mm=None):
    if nut_g <= 0:
        raise ValueError("weigh one nut in grams")
    if radius_mm is None:
        radius_mm = 7700 / nut_g
    if not 53 <= radius_mm <= 78:
        raise ValueError("nut center outside printable thread")
    r = radius_mm / 1000
    s = mj.MjSpec()
    add_worktable(s, "light_gray")
    w = s.worldbody
    base = w.add_body(name="station")
    steel = (0.19, 0.26, 0.32)
    trim = (0.58, 0.69, 0.72)

    def skin(body, asset, n, c, p=(0, 0, 0)):
        mesh(HERE, s, body, n, asset, p, c)

    skin(base, "dish", "dish", (0.30, 0.40, 0.43), (0.32, 0, 0.740))

    def block(n, p, size, c=steel, angle=0, friction=0.00035):
        g = box(base, n, p, size, c, solid=True)
        g.quat = [np.cos(angle / 2), 0, np.sin(angle / 2), 0]
        g.condim = 6
        g.friction = [0.58, 0.0002, friction]
        g.group = 3
        return g

    def slope(n, x, x2, z, z2, y, width, th=0.006):
        length = np.hypot(x - x2, z - z2)
        a = -np.arctan2(z2 - z, x2 - x)
        block(
            n,
            [(x + x2) / 2 - th / 2 * np.sin(a), y, (z + z2) / 2 - th / 2 * np.cos(a)],
            [length, width, th],
            (0.28, 0.36, 0.40),
            a,
            0.00078 if n == "frontSlope" else 0.00032,
        )

    block("tray", (0.312, 0, 0.743), (0.336, 0.474, 0.006))
    block("front", (0.149, 0, 0.773), (0.010, 0.474, 0.054))
    block("rear", (0.475, 0, 0.773), (0.010, 0.474, 0.054))
    slope("frontSlope", 0.154, 0.225, 0.779, 0.752, 0, 0.462)
    slope("backSlope", 0.225, 0.47, 0.752, 0.780, 0, 0.462)
    for side in [0, 1]:
        sign = 2 * side - 1
        block(f"edge{side}", (0.312, sign * 0.234, 0.773), (0.316, 0.006, 0.054))
    for side in [0, 1]:
        sign = side * 2 - 1
        c = colors[side]
        yaw = sign * np.deg2rad(23)
        rotation = [np.cos(yaw / 2), 0, 0, np.sin(yaw / 2)]
        base = w.add_body(
            name=f"hopper{side}",
            mocap=True,
            pos=[0.37, sign * 0.108, 0.912],
            quat=rotation,
        )
        skin(base, "bucket", "bucket" + str(side), c)
        for i, t in enumerate([-1, 1]):
            block(f"end{side}_{i}", (0, t * 0.074, 0.028), (0.065, 0.004, 0.044), c)
            block(f"wall{side}_{i}", (t * 0.03, 0, 0.028), (0.005, 0.144, 0.044), c)
            block(
                f"ear{side}_{i}",
                (0.050, t * 0.051, 0.048),
                (0.036, 0.036, 0.004),
                steel,
            )
            tag(base, 24 + side * 2 + i, 0.050, t * 0.051, 0.05)
        skin(base, "stand", "stand" + str(side), steel)
        skin(base, "pin", "pin" + str(side), trim, (0.080, 0, 0))
        for i, t in enumerate([-1, 1]):
            block(f"post{side}_{i}", (0.174, t * 0.079, -0.077), (0.016, 0.007, 0.19))
            block(f"brace{side}_{i}", (0.088, t * 0.079, 0.015), (0.184, 0.007, 0.016))
            block(f"boss{side}_{i}", (0.080, t * 0.079, 0.001), (0.016, 0.007, 0.020))
            block(
                f"support{side}_{i}", (0.103, t * 0.079, -0.077), (0.134, 0.007, 0.013)
            )
        skin(base, "chute", "chute" + str(side), trim)
        slope(f"slide{side}", -0.047, 0.042, -0.100, -0.074, 0, 0.15, 0.004)
        b = base.add_body(name=f"gate{side}", pos=(0.08, 0, 0))
        b.add_joint(
            name=f"tip{side}",
            type=mj.mjtJoint.mjJNT_HINGE,
            axis=[0, -1, 0],
            limited=True,
            range=[0, 38],
            damping=0.015,
            solref_limit=[0.006, 1],
            solimp_limit=[0.98, 0.999, 0.0001, 0.5, 2],
        )

        def gate(n, p, size, mass, c, b=b, side=side):
            g = box(b, n + str(side), p, size, c, mass, True)
            g.contype = 512
            g.conaffinity = 64 + 128
            g.condim = 6
            g.friction = [0.48, 0.0002, 0.00025]
            g.group = 3

        skin(b, "rocker", "rocker" + str(side), (0.44, 0.56, 0.57))
        gate(
            "floor",
            (-0.058, 0, 0),
            (0.116, 0.145, 0.008),
            0.055,
            (0.40, 0.47, 0.49),
        )
        gate("lever", (0.044, 0, 0), (0.091, 0.022, 0.022), 0.014, trim)
        skin(b, "nut", "nut" + str(side), (0.65, 0.67, 0.71), (r, 0, 0))
        gate("weight", (r, 0, 0), (0.019, 0.036, 0.036), nut_g / 1000, trim)
    for i, name in enumerate(objects):
        kind = i // 3
        p = w.add_body(
            name=name,
            pos=(
                [0.235, 0.289, 0.223][i - 6] if kind == 2 else 0.236,
                [-0.196, 0.185, 0.20][i - 6] if kind == 2 else lane[i],
                0.774,
            ),
        )
        p.add_freejoint(name=name)
        skin(p, names[kind], name + "skin", colors[kind])
        p.add_geom(
            name=name,
            type=mj.mjtGeom.mjGEOM_SPHERE if kind < 2 else mj.mjtGeom.mjGEOM_CYLINDER,
            size=[0.018, 0.014, 0],
            mass=0.025,
            group=3,
            contype=128,
            conaffinity=1023,
            condim=6,
            friction=[0.6, 0.00015, 0.00032],
            solref=[0.006, 1],
        )
    return Workcell(s, objects, (0.33, 0, 0.78, 0.76))
