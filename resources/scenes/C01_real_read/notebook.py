import mujoco

from playground_lite.resources.scenes.A01_basic.scene import (
    BasicOperationScene,
)
from playground_lite.resources.scenes.shared.worktable import (
    add_worktable,
)


def real_read_scene():
    environment = mujoco.MjSpec()
    add_worktable(environment, "light_gray")
    return BasicOperationScene(
        grippers=True,
        environment=environment,
        object_names=[],
        keep_cameras=True,
        head_camera_pitch=34,
    )
