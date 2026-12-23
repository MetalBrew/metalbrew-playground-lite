import mujoco
import numpy as np

from playground_lite.src.scenes.shared.build.robot.scene import (
    RobotScene,
)
from playground_lite.src.scenes.shared.build.worktable import (
    add_worktable,
)


def real_read_scene():
    environment = mujoco.MjSpec()
    add_worktable(environment, "light_gray")
    return RobotScene(
        grippers=True,
        environment=environment,
        object_names=[],
        head_home=(0, np.deg2rad(34)),
    )
