from typing import ClassVar

import cv2 as cv
import mujoco as mj
import numpy as np

from playground_lite.src.scenes.shared.build.robot.scene import RobotScene

D = cv.aruco.getPredefinedDictionary(cv.aruco.DICT_APRILTAG_16h5)


def box(b, name, center, size, color, mass=0, solid=False):
    return b.add_geom(
        name=name,
        type=mj.mjtGeom.mjGEOM_BOX,
        pos=center,
        size=np.array(size) / 2,
        rgba=(*color, 1),
        mass=mass,
        contype=(128 if mass else 256) if solid else 0,
        conaffinity=511 if solid else 0,
        condim=4,
        friction=(1.3, 0.01, 0.001),
        solref=(0.006, 1),
    )


def tag(b, i, x, y, z, scale=1):
    pixels = cv.aruco.generateImageMarker(D, i, 6)
    box(
        b,
        f"patch{i}",
        (x, y, z + 0.00008),
        (0.030 * scale, 0.030 * scale, 0.00016),
        (0.99,) * 3,
    )
    for r, c in zip(*np.where(pixels == 0)):
        box(
            b,
            f"ink{i}_{r}_{c}",
            (x + (c - 2.5) * 0.004 * scale, y + (2.5 - r) * 0.004 * scale, z + 0.00020),
            (0.004 * scale, 0.004 * scale, 0.00010),
            (0.009,) * 3,
        )


def mesh(directory, spec, body, name, asset, pos, color):
    path = directory / "cad" / (asset + ".stl")
    if not any(x.name == asset for x in spec.meshes):
        spec.add_mesh(
            name=asset,
            file=str(path),
            scale=[0.001] * 3,
            inertia=mj.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
        )
    return body.add_geom(
        name=name,
        type=mj.mjtGeom.mjGEOM_MESH,
        meshname=asset,
        pos=pos,
        rgba=(*color, 1),
        contype=0,
        conaffinity=0,
        mass=0,
    )


class Workcell(RobotScene):
    render_flex = True
    camera: ClassVar = {"position": [0.10, 2.46, 0.51], "target": [0.36, 0.87, 0]}

    def __init__(self, spec, names, view):
        self.view = view
        super().__init__(
            environment=spec,
            grippers=True,
            object_names=names,
            head_home=(0, np.deg2rad(34)),
        )
        arm = np.array(
            [
                -0.91361677,
                -1.52982844,
                1.7513554,
                0.18713885,
                -0.00831195,
                0.62072878,
                -0.15447868,
            ]
        )
        self.data.qpos[:23] = 0
        self.data.qpos[2] = 0.115
        self.data.qpos[3:10] = arm
        self.data.qpos[13:20] = arm * [1, -1, -1, 1, -1, -1, 1]
        self.data.qvel[:] = 0
        self.home[:23] = self.data.qpos[:23]
        self.model.eq_data[self.motion_eq, 0] = self.data.qpos[self.controlled_q]
        mj.mj_forward(self.model, self.data)

    def configure_spec(self, spec):
        x, y, z, span = self.view
        spec.worldbody.add_camera(
            name="overhead",
            pos=(x, y, z + 0.95),
            fovy=np.degrees(2 * np.arctan(span / 1.9)),
        )
