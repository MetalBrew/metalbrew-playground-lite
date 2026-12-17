import mujoco

from playground_lite.resources.scenes.A01_basic.scene import (
    BasicOperationScene,
)


def position_scene():
    return BasicOperationScene(
        grippers=True, environment=mujoco.MjSpec(), object_names=[]
    )
