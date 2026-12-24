from xml.etree import ElementTree

import mujoco
import numpy as np

from core.robots.eef import END_EFFECTOR_MODELS

WRIST_YAW = 0.12
GRIP_FRICTION = (6.0, 0.03, 0.0001)  # sliding, torsional, rolling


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
    frame = wrist.add_frame()
    asset_side = side
    if kind == "gripper":
        scene.delete(scene.camera(f"{side}_wrist_camera"))
        scene.delete(scene.geom(f"{side}_wrist_camera_lens"))
        lateral = geometry.pos[1] - scene.numeric(f"{side}_hand_mount").data[1]
        if lateral != 0:
            asset_side = "left" if lateral > 0 else "right"
        frame.pos = geometry.pos
        frame.quat = geometry.quat
    else:
        scene.delete(scene.body(f"{side}_wrist_camera_link"))
        source = ElementTree.parse(END_EFFECTOR_MODELS[kind][side])
        pose = source.find("./custom/numeric[@name='wrist_pose']")
        x, y, z, qw, qx, qy, qz = map(float, pose.get("data").split())
        if y * wrist.pos[1] > 0:
            y, z = -y, -z
            qw, qx, qy, qz = -qx, qw, -qz, qy
        frame.pos = (x, y, z)
        frame.quat = (qw, qx, qy, qz)
    scene.delete(geometry)
    transform = np.eye(4)
    rotation = np.empty(9)
    mujoco.mju_quat2Mat(rotation, frame.quat)
    transform[:3, :3] = rotation.reshape(3, 3)
    transform[:3, 3] = frame.pos
    return transform, asset_side


def attach_end_effector(scene, kind, side, asset_side, mount):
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
    if kind == "gripper":
        for geom in end.geoms:
            if geom.contype or geom.conaffinity:
                geom.group = 3
            if geom.name.endswith("_finger_collision"):
                geom.friction = GRIP_FRICTION
                geom.condim = 4
        motor = end.actuator(f"dm_{side}_gripper_drive_joint")
        if motor.gear[0] < 0:
            drive = end.joint(motor.target)
            drive.axis = -drive.axis
            drive.range = -drive.range[::-1]
            motor.gear[0] = 1
    else:
        wrist = scene.body(f"{side}_wrist_pitch_link")
        wrist.mass = 0
        wrist.inertia = np.zeros(3)
        end.camera("wrist_camera").name = f"{side}_wrist_camera"
        # Keep OS hardware/cover exclusions while reserving Lite's low bits for scene objects.
        hardware, scene_mask = 64, 511
        # Scene-specific contacts (grains, tools and cables) also use bits 9 and 10.
        left, right = 1 << 11, 1 << 12
        cover, opposite = (left, right) if side == "left" else (right, left)
        for geom in end.geoms:
            if geom.group != 2:
                continue
            is_cover = geom.contype != 2
            geom.contype = cover if is_cover else hardware
            geom.conaffinity = (
                scene_mask & ~hardware if is_cover else scene_mask
            ) | opposite
            geom.condim = 4
            geom.group = 3
            if is_cover or "_finger_" in geom.meshname or "_thumb_" in geom.meshname:
                geom.friction = GRIP_FRICTION
        arm = scene.body(f"{side}_wrist_yaw_link").geoms[0]
        for geom in end.body(f"{side[0]}_mount").geoms:
            if geom.group == 3:
                geom.contype, geom.conaffinity = arm.contype, arm.conaffinity
    for mesh in end.meshes:
        mesh.maxhullvert = 64
    for name in (
        "timestep",
        "integrator",
        "cone",
        "impratio",
        "jacobian",
        "solver",
        "iterations",
        "tolerance",
    ):
        setattr(end.option, name, getattr(scene.option, name))
    frame = scene.body(f"{side}_wrist_pitch_link").add_frame()
    mujoco.mju_mat2Quat(frame.quat, mount[:3, :3].ravel())
    frame.pos = mount[:3, 3]
    scene.attach(end, frame=frame, prefix=f"{side}/")

    if kind == "gripper":
        body = scene.body(f"{side}/dm_{side}_gripper_base")
        position = scene.site(f"{side}/dm_{side}_gripper_tcp").pos.copy()
        scene.add_exclude(bodyname1=f"{side}_wrist_roll_link", bodyname2=body.name)
    else:
        body = scene.body(f"{side}/{side[0]}_wrist")
        position = (0, 0, 0)
    body.add_site(
        name=f"{side}_tcp", pos=position, size=(0.001, 0, 0), rgba=(0, 0, 0, 0)
    )
