"""The printable 3MF supplies the two-tone visual meshes, including the tags."""

from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import mujoco as mj
import numpy as np

from playground_lite.resources.scenes.A01_basic.end_effectors import add_gripper_tcp
from playground_lite.resources.scenes.A01_basic.scene import (
    FORWARD_ARM,
    BasicOperationScene,
)
from playground_lite.resources.scenes.shared.worktable import TABLE_TOP, add_worktable


def printed_parts(spec, bodies):
    with ZipFile(Path(__file__).with_name("AprilTag_01_02.3mf")) as archive:
        items = ET.fromstring(archive.read("3D/3dmodel.model")).findall(".//{*}object")
        for index, (body, item) in enumerate(zip(bodies, items, strict=True), 1):
            parts = ET.fromstring(archive.read(f"3D/Objects/object_{index}.model"))
            for part, component in zip(
                parts.findall(".//{*}object"),
                item.findall(".//{*}component"),
                strict=True,
            ):
                name = "print_" + part.get("id")
                transform = np.fromstring(component.get("transform"), sep=" ").reshape(
                    4, 3
                )
                vertices = np.array(
                    [[v.get(k) for k in "xyz"] for v in part.findall(".//{*}vertex")],
                    float,
                )
                faces = np.array(
                    [
                        [f.get(k) for k in ("v1", "v2", "v3")]
                        for f in part.findall(".//{*}triangle")
                    ],
                    int,
                )
                spec.add_mesh(
                    name=name,
                    uservert=(
                        (vertices @ transform[:3] + transform[3]) * 0.001
                    ).ravel(),
                    userface=faces.ravel(),
                    inertia=mj.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
                )
                ink = part.get("id") in ("2", "5")
                body.add_geom(
                    type=mj.mjtGeom.mjGEOM_MESH,
                    meshname=name,
                    rgba=[0.008 if ink else 0.96] * 3 + [1],
                    contype=0,
                    conaffinity=0,
                    mass=0,
                )


class TagPick(BasicOperationScene):
    def configure_spec(self, spec):
        for side in ("left", "right"):
            add_gripper_tcp(spec, side)
            camera = spec.camera(f"head_{side}_camera")
            camera.fovy = 54
        spec.body("head_yaw_link").quat = [np.cos(0.23), 0, 0, -np.sin(0.23)]

    def __init__(self):
        spec = mj.MjSpec()
        add_worktable(spec, "wood")
        cylinder = spec.worldbody.add_body(
            name="cylinder", pos=(0.38, -0.233, TABLE_TOP + 0.0301)
        )
        pad = spec.worldbody.add_body(
            name="pad", pos=(0.315, -0.169, TABLE_TOP + 0.0031)
        )
        printed_parts(spec, [cylinder, pad])
        for body in (cylinder, pad):
            body.add_freejoint()
        contact = {
            "group": 3,
            "contype": 128,
            "conaffinity": 511,
            "condim": 4,
            "friction": (1.5, 0.003, 0.0001),
            "solref": (0.004, 1),
            "solimp": (0.99, 0.999, 0.0002, 0.5, 2),
        }
        cylinder.add_geom(
            type=mj.mjtGeom.mjGEOM_CYLINDER,
            size=(0.024, 0.03, 0),
            mass=0.045,
            **contact,
        )
        pad.add_geom(
            type=mj.mjtGeom.mjGEOM_CYLINDER,
            size=(0.029, 0.0022, 0),
            pos=(0, 0, -0.0008),
            mass=0.025,
            **contact,
        )
        for angle in np.arange(48) * np.pi / 24:
            pad.add_geom(
                type=mj.mjtGeom.mjGEOM_BOX,
                size=(0.002, 0.0019, 0.0008),
                pos=(0.027 * np.cos(angle), 0.027 * np.sin(angle), 0.0022),
                quat=(np.cos(angle / 2), 0, 0, np.sin(angle / 2)),
                mass=0.0001,
                **contact,
            )
        super().__init__(
            grippers=True,
            arm_home=FORWARD_ARM,
            environment=spec,
            object_names=["cylinder", "pad"],
            keep_cameras=True,
            head_camera_pitch=34,
        )
        # Start above the empty corner with the jaws vertical.
        q = self.data.qpos
        q[self.controlled_q[:3]] = 0
        q[self.controlled_q[3:10]] = [
            -0.6204,
            -1.0693,
            0.9599,
            0.021,
            1.0445,
            0.4364,
            1.2712,
        ]
        self.data.qvel[:] = 0
        self.home[:] = q
        self.model.eq_data[self.motion_eq, 0] = q[self.controlled_q]
        mj.mj_forward(self.model, self.data)
