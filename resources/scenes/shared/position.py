import mujoco

from playground_lite.resources.scenes.A01_basic.end_effectors import WRIST_YAW
from playground_lite.resources.scenes.A01_basic.scene import (
    BasicOperationScene,
)


def position_scene():
    return BasicOperationScene(
        grippers=True,
        arm_home=(-0.6, 0.15, 0, 0.8, 0, -WRIST_YAW, 0),
        environment=mujoco.MjSpec(),
        object_names=[],
    )
