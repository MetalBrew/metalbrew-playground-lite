from xml.etree import ElementTree

import mujoco
import numpy as np

from core.robots.eef import END_EFFECTOR_MODELS, set_wuji_mount

WRIST_YAW = 0.12


def end_effector_geoms(model):
    return [
        [
            g
            for g, body in enumerate(model.geom_bodyid)
            if model.body(body).name.startswith(prefix)
        ]
        for prefix in ("left/", "right/")
    ]


def prepare_end_effector(scene, kind, side):
    name = f"{side}_wrist_pitch_link"
    wrist = scene.body(name)
    geometry = next(geom for geom in wrist.geoms if geom.meshname == name)
    mount = np.asarray(scene.numeric(f"{side}_hand_mount").data)
    frame = wrist.add_frame()
    lateral = geometry.pos[1] - mount[1]
    asset_side = side
    if kind == "gripper":
        if lateral != 0:
            asset_side = "left" if lateral > 0 else "right"
        frame.pos = geometry.pos
        frame.quat = geometry.quat
    else:
        set_wuji_mount(side, frame, mount, lateral)
    scene.delete(geometry)
    transform = np.eye(4)
    rotation = np.empty(9)
    mujoco.mju_quat2Mat(rotation, frame.quat)
    transform[:3, :3] = rotation.reshape(3, 3)
    transform[:3, 3] = frame.pos
    return transform, asset_side


def add_gripper_tcp(spec, side):
    """Midpoint of the parallel finger pads in the gripper mount frame."""
    spec.body(f"{side}/dm_{side}_gripper_base").add_site(
        name=f"{side}_tcp",
        pos=(0.14625, 0.023 if side == "left" else -0.023, -0.00022),
        size=(0.001, 0, 0),
        rgba=(0, 0, 0, 0),
    )


def attach_end_effector(
    scene, kind, side, asset_side, *, quaternion, position, keep_cameras=False
):
    path = END_EFFECTOR_MODELS[kind][asset_side]
    if asset_side != side:
        xml = ElementTree.parse(path)
        for element in xml.iter():
            for key, value in element.attrib.items():
                if key != "file":
                    element.set(
                        key,
                        value.replace(
                            f"dm_{asset_side}_gripper", f"dm_{side}_gripper"
                        ).replace(f"{asset_side}_wrist_camera", f"{side}_wrist_camera"),
                    )
        compiler = xml.getroot().find("compiler")
        compiler.set(
            "meshdir", str((path.parent / compiler.get("meshdir", "")).resolve())
        )
        end = mujoco.MjSpec.from_string(
            ElementTree.tostring(xml.getroot(), encoding="unicode")
        )
    else:
        end = mujoco.MjSpec.from_file(str(path))
        end.meshdir = str((path.parent / end.meshdir).resolve())
    if not keep_cameras:
        for camera in tuple(end.cameras):
            end.delete(camera)
    for mesh in end.meshes:
        mesh.maxhullvert = 64
    for name in (
        "timestep",
        "integrator",
        "jacobian",
        "solver",
        "iterations",
        "tolerance",
    ):
        setattr(end.option, name, getattr(scene.option, name))
    frame = scene.body(f"{side}_wrist_pitch_link").add_frame()
    frame.quat = quaternion
    frame.pos = position
    scene.attach(end, frame=frame, prefix=f"{side}/")
