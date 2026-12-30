from pathlib import Path
from typing import ClassVar

import mujoco as mj
import numpy as np

from ...shared.build.robot.scene import RobotScene
from ...shared.build.worktable import TABLE_TOP, add_worktable
from .fixture import collision, printed, set_home


class Probe(RobotScene):
    camera: ClassVar[dict] = {
        "position": [1.02, 1.42, 0.60],
        "target": [0.34, 0.90, 0.13],
    }

    def __init__(self, *, grippers=True):
        env = mj.MjSpec()
        add_worktable(env, "wood")
        board = env.worldbody.add_body(
            name="fixture",
            pos=(0.355, -0.195, TABLE_TOP),
            quat=(np.sqrt(0.5), 0, 0, -np.sqrt(0.5)),
        )
        printed(
            env,
            board,
            Path(__file__).with_name("Board.3mf"),
            "Board",
            [0, 0, 0],
            np.eye(3),
        )
        collision(board, [0, 0, 1], [108, 88, 1], 0)
        # Circular seats, 16 flat tangent facets on the 45 degree cone.
        # Tile the surface into rectangles and carve out a single seat per tile.
        seat = [(-92, 72), (92, 72), (-92, -72), (92, -72), (0, 0), (-92, 0), (92, 0)]
        for index, (x, y) in enumerate(seat):
            a, b = (-108, -46) if x < 0 else (46, 108) if x > 0 else (-46, 46)
            c, d = (-88, -36) if y < 0 else (36, 88) if y > 0 else (-36, 36)
            if x == 0:
                c, d = -88, 88
            for lo, hi, bot, top in [
                (a, x - 10, c, d),
                (x + 10, b, c, d),
                (x - 10, x + 10, c, y - 10),
                (x - 10, x + 10, y + 10, d),
            ]:
                collision(
                    board,
                    [(lo + hi) / 2, (bot + top) / 2, 5],
                    [(hi - lo) / 2, (top - bot) / 2, 3],
                    0,
                )
            for j in range(16):
                angles = np.arange(j, j + 2) * np.pi / 8
                ray = np.column_stack((np.cos(angles), np.sin(angles)))
                edge = 10 * ray / np.max(np.abs(ray), axis=1)[:, None]
                verts = []
                for z, r in [(2, 2), (8, 8)]:
                    xy = np.vstack((ray * r / np.cos(np.pi / 16), edge)) + [x, y]
                    verts.extend(np.c_[xy, np.full(4, z)])
                key = f"seat_{index}_{j}"
                env.add_mesh(name=key, uservert=np.array(verts).ravel() * 0.001)
                board.add_geom(
                    type=mj.mjtGeom.mjGEOM_MESH,
                    meshname=key,
                    group=3,
                    contype=128,
                    conaffinity=511,
                    mass=0,
                )
        # The free body frame coincides with the gripper TCP at insertion.
        body = env.worldbody.add_body(
            name="probe",
            pos=(0.510, -0.27, TABLE_TOP + 0.0137),
        )
        body.add_freejoint()
        printed(
            env,
            body,
            Path(__file__).with_name("Probe.3mf"),
            "Probe",
            [-10.69, 0, 0],
            [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
        )
        collision(body, [5.4, 0, 0], [16.09, 8.3, 11.68], 0.009)
        for z in (-12.64, 12.64):
            collision(body, [5.4, 0, z], [16.09, 12, 0.96], 0.001)
        collision(body, [22.99, 0, 0], [1.5, 13, 13.6], 0.004)
        collision(body, [33.49, 0, 0], [9, 10, 10], 0.005)
        collision(body, [62.4, 0, 0], [19.91, 3.2, 3.2], 0.002)
        collision(body, [82.31, 0, 0], [5, 0, 0], 0.001, mj.mjtGeom.mjGEOM_SPHERE)
        # Stiff plastic contact for the guide lips and grip.
        for geom in body.geoms:
            if geom.contype:
                geom.priority = 2
                geom.condim = 4
                geom.friction = [4, 0.025, 0.0001]
                geom.solref = [0.0025, 1]
                geom.solimp = [0.97, 0.997, 0.0005, 0.5, 2]
        super().__init__(
            grippers=grippers,
            environment=env,
            object_names=["probe"],
            head_home=(-0.36, 0.64),
        )

    def prepare_export(self):
        set_home(
            self,
            {
                "right": [
                    -0.506946,
                    -0.765596,
                    0.792126,
                    0.270827,
                    1.032713,
                    -0.351986,
                    -0.281598,
                ]
            },
        )


create_scene = Probe
