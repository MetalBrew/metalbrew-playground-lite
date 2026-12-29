from typing import ClassVar

import mujoco as mj
import numpy as np

from ...shared.build.robot.scene import RobotScene
from ...shared.build.worktable import TABLE_TOP, add_worktable


HALF_HEIGHT = 160


def pipe_frame(spec, rack, x, right, left, z, color):
    name = f"pipe_{x}"
    rise = HALF_HEIGHT - 22
    corners = np.array(
        [
            [left - 22, z + rise],
            [right + 22, z + rise],
            [right + 22, z - rise],
            [left - 22, z - rise],
        ]
    )
    angles = np.arange(4)[:, None] * np.pi / 2 + np.linspace(0, np.pi / 2, 13)
    radial = np.stack((np.cos(angles), np.sin(angles)), axis=-1)
    path = corners[:, None, :] + 34 * radial
    ring = np.arange(24) * np.pi / 12
    vertices = np.empty((path.size // 2, len(ring), 3))
    vertices[:, :, 0] = 12 * np.sin(ring)
    vertices[:, :, 1:] = path.reshape(-1, 1, 2) + radial.reshape(-1, 1, 2) * (
        12 * np.cos(ring)[:, None]
    )
    a = np.arange(vertices.size // 3).reshape(vertices.shape[:2])
    b = np.roll(a, -1, axis=0)
    c, d = np.roll(b, -1, axis=1), np.roll(a, -1, axis=1)
    spec.add_mesh(
        name=name,
        uservert=vertices.ravel() * 0.001,
        userface=np.stack((a, b, c, a, c, d), axis=-1).ravel(),
        inertia=mj.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
    )
    rack.add_geom(
        type=mj.mjtGeom.mjGEOM_MESH,
        meshname=name,
        pos=(x * 0.001, 0, 0),
        rgba=color,
        contype=0,
        conaffinity=0,
        mass=0,
    )
    points = path[:, ::3].reshape(-1, 2)
    for start, end in zip(points, np.roll(points, -1, axis=0)):
        rack.add_geom(
            type=mj.mjtGeom.mjGEOM_CAPSULE,
            size=(0.012, 0, 0),
            fromto=np.array([x, *start, x, *end]) * 0.001,
            group=3,
            contype=128,
            conaffinity=511,
        )


class SlotPick(RobotScene):
    camera: ClassVar = {"position": [1.17, 1.49, 0.98], "target": [0.34, 1.01, 0.0]}

    def __init__(self, *, grippers=True):
        spec = mj.MjSpec()
        add_worktable(spec, "light_gray")
        rack = spec.worldbody.add_body(name="rack", pos=(0, 0, TABLE_TOP))
        cartridge = spec.worldbody.add_body(
            name="cartridge", pos=(0.654, 0, TABLE_TOP + 0.3151)
        )
        cartridge.add_freejoint(name="cartridge")
        ink = (0.09, 0.16, 0.21, 1)
        teal = (0.02, 0.54, 0.53, 1)
        orange = (1, 0.36, 0.045, 1)
        white = (0.88, 0.92, 0.91, 1)

        def part(body, pos, size, color, mass=0):
            body.add_geom(
                type=mj.mjtGeom.mjGEOM_BOX
                if len(size) == 3
                else mj.mjtGeom.mjGEOM_CYLINDER,
                pos=np.multiply(pos, 0.001),
                size=np.multiply(size, 0.0005),
                rgba=color,
                mass=mass,
                contype=128,
                conaffinity=511,
                condim=4,
                friction=(1.5, 0.003, 0.0001),
                solref=(0.004, 1),
            )

        part(rack, (475, -75, 5), (510, 550, 10), ink)
        for x, right, left, z, color in (
            (422, -190, 110, 330, ink),
            (461, -100, 180, 260, teal),
            (500, -135, 135, 350, orange),
        ):
            pipe_frame(spec, rack, x, right, left, z, color)
            foot = z - HALF_HEIGHT - 12
            for y in (right + 34, left - 34):
                part(rack, (x, y, (foot + 10) / 2), (24, foot - 10), color)
                part(rack, (x, y, 19), (36, 18), ink)
                part(rack, (x, y, 34), (30, 12), white)
                part(rack, (x, y, foot - 19), (30, 16), ink)
        for x, y, height, color in ((315, -280, 50, teal), (654, 0, 275, orange)):
            part(rack, (x, y, 16), (100, 12), color)
            part(rack, (x, y, height / 2 + 5), (60, height - 34), white)
            part(rack, (x, y, height - 6), (68, 12), color)
        part(cartridge, (0, 0, 0), (30, 44, 68), orange, 0.024)
        for z in (-37, 37):
            part(cartridge, (0, 0, z), (36, 58, 6), ink, 0.006)
        super().__init__(
            grippers=grippers,
            environment=spec,
            object_names=["cartridge"],
            arm_home=(-0.56, 0.68, 0, 0.65, 0, 0, 0),
            head_home=(0, 0.45),
        )


create_scene = SlotPick
