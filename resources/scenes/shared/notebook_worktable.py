import mujoco
import numpy as np

from playground_lite.resources.scenes.A01_basic.scene import (
    BasicOperationScene,
)
from playground_lite.resources.scenes.shared.worktable import (
    add_worktable,
)


def notebook_worktable(*, finish, objects="", object_names=(), decorate=None):
    environment = mujoco.MjSpec.from_string(f"""<mujoco><worldbody>
      {objects}
      <body name="tcp"><site name="grasp_tcp" pos=".115 .023 0" size=".004" rgba="0 0 0 0"/></body>
    </worldbody></mujoco>""")
    add_worktable(
        environment,
        finish,
        contact={"contype": 256, "conaffinity": 511, "friction": (1, 0.01, 0.001)},
    )
    if decorate:
        decorate(environment)
    scene = BasicOperationScene(
        grippers=True,
        environment=environment,
        object_names=list(object_names),
        body_attachments=[
            ("tcp", "right/dm_right_gripper_base", "", (0, 0, 0), (1, 0, 0, 0))
        ],
        keep_cameras=True,
    )
    site = scene.model.site("grasp_tcp").id
    body = scene.model.site_bodyid[site]
    center = np.mean(
        [
            scene.data.geom(f"right/dm_right_gripper_{side}_finger_collision").xpos
            for side in ("left", "right")
        ],
        axis=0,
    )
    scene.model.site_pos[site] = scene.data.xmat[body].reshape(3, 3).T @ (
        center - scene.data.xpos[body]
    )
    mujoco.mj_forward(scene.model, scene.data)
    return scene
