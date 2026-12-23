import mujoco

from playground_lite.src.scenes.shared.build.robot.end_effectors import WRIST_YAW
from playground_lite.src.scenes.shared.build.robot.scene import (
    RobotScene,
)


def create_scene(*, grippers):
    return RobotScene(
        grippers=grippers,
        arm_home=(-0.6, 0.15, 0, 0.8, 0, -WRIST_YAW, 0),
        environment=mujoco.MjSpec(),
        object_names=[],
    )
