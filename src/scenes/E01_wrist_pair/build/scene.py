from pathlib import Path
from typing import ClassVar

import mujoco as mj
import numpy as np

from ...shared.build.robot.scene import RobotScene
from ...shared.build.worktable import TABLE_TOP, add_worktable
from .fixture import collision, printed, set_home


class WristPair(RobotScene):
    camera: ClassVar[dict] = {
        "position": [1.15, 1.46, -0.53],
        "target": [0.32, 1.0, 0.0],
    }

    def __init__(self, *, grippers=True):
        env = mj.MjSpec()
        add_worktable(env, "wood")
        for side, y in (("left", 0.27), ("right", -0.27)):
            # A narrow tabletop slot keeps each free card upright for translation.
            for dx in (-0.00454, 0.00454):
                env.worldbody.add_geom(
                    type=mj.mjtGeom.mjGEOM_BOX,
                    pos=[0.533 + dx, y, TABLE_TOP + 0.009],
                    size=[0.003, 0.042, 0.009],
                    rgba=[0.28, 0.32, 0.34, 1],
                    contype=256,
                    conaffinity=511,
                )
            body = env.worldbody.add_body(
                name=f"{side}_tag", pos=[0.51, y, TABLE_TOP + 0.0721]
            )
            body.add_freejoint()
            printed(
                env,
                body,
                Path(__file__).with_name("Wrists.3mf"),
                side.title(),
                [24.49, 0, -34],
                [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
            )
            collision(body, [5.4, 0, 0], [16.09, 8.3, 11.68], 0.009)
            for z in (-12.64, 12.64):
                collision(body, [5.4, 0, z], [16.09, 12, 0.96], 0.001)
            collision(body, [22.99, 0, -34], [1.5, 38, 38], 0.016)
            collision(body, [22.99, 0, 8.8], [1.5, 13, 4.8], 0.001)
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
            object_names=["left_tag", "right_tag"],
            head_home=(0, 0.52),
        )

    def prepare_export(self):
        right = np.array(
            [-0.506946, -0.765596, 0.792126, 0.270827, 1.032713, -0.351986, -0.281598]
        )
        set_home(self, {"right": right, "left": right * [1, -1, -1, 1, -1, -1, 1]})


create_scene = WristPair
