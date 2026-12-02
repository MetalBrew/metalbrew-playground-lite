import mujoco
import numpy as np

from playground_lite.scenarios.application_scenarios.basic_operation.scene import (
    BasicOperationScene,
)
from playground_lite.scenarios.application_scenarios.worktable import (
    add_worktable,
)


def position_scene():
    return BasicOperationScene(
        grippers=True, environment=mujoco.MjSpec(), object_names=[]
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


def visual_servo_scene(*, ruler=False):
    environment = mujoco.MjSpec.from_string("""<mujoco><worldbody>
      <body name="cube" pos=".57 -.15 .762"><freejoint/><geom name="red_cube" type="box" size=".015 .015 .02" mass=".05" rgba=".9 .1 .1 1" contype="256" conaffinity="511" condim="4" friction="2 .01 .001" solref=".006 1"/></body>
      <body name="tcp"><site name="grasp_tcp" pos=".115 .023 0" size=".004" rgba="0 0 0 0"/></body>
    </worldbody></mujoco>""")
    add_worktable(
        environment,
        "wood" if ruler else "light_gray",
        contact={"contype": 256, "conaffinity": 511, "friction": (1, 0.01, 0.001)},
    )
    if ruler:
        environment.delete(environment.body("cube"))
        for millimeter in range(-200, 201, 10):
            length = (
                0.05 if millimeter == 0 else 0.018 if millimeter % 50 == 0 else 0.01
            )
            environment.worldbody.add_geom(
                name=f"tick_{millimeter}",
                type=mujoco.mjtGeom.mjGEOM_BOX,
                pos=(0.485 + length / 2, -0.16 + millimeter / 1000, 0.7426),
                size=(length / 2, 0.0005, 0.0001),
                rgba=(0.8, 0.1, 0.1, 1) if millimeter == 0 else (0.15, 0.22, 0.24, 1),
                contype=0,
                conaffinity=0,
            )
        environment.worldbody.add_geom(
            name="ruler",
            type=mujoco.mjtGeom.mjGEOM_BOX,
            pos=(0.51, -0.16, 0.7415),
            size=(0.025, 0.205, 0.001),
            rgba=(0.97, 0.95, 0.90, 1),
            contype=0,
            conaffinity=0,
        )
    scene = BasicOperationScene(
        grippers=True,
        environment=environment,
        object_names=[] if ruler else ["cube"],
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
