import json
from pathlib import Path
from types import SimpleNamespace

import mujoco
import numpy as np

from core.robots import semi_lv1_lift as robot
from playground_lite.resources.models.export import (
    RESULTS,
    SPECS,
    compact,
    export_scene,
    model_source,
)
from playground_lite.resources.models.pack import pack_scenes
from playground_lite.resources.scenes.A01_basic.end_effectors import (
    WRIST_YAW,
    add_gripper_tcp,
    attach_end_effector,
    prepare_end_effector,
)
from visualization.runtime import load_model


def create_model():
    captured = []
    position_gains = {}

    def configure(spec):
        for geom in spec.geoms:
            if geom.contype & (1 | 8 | 16):
                geom.conaffinity |= 1 | 8 | 16
        for side in ("right", "left"):
            spec.delete(spec.body(f"{side}_hand_target"))
            spec.delete(spec.camera(f"{side}_wrist_camera"))
            spec.delete(spec.geom(f"{side}_wrist_camera_lens"))
            transform, asset = prepare_end_effector(spec, "gripper", side)
            quat = np.empty(4)
            mujoco.mju_mat2Quat(quat, transform[:3, :3].ravel())
            attach_end_effector(
                spec,
                "gripper",
                side,
                asset,
                position=transform[:3, 3],
                quaternion=quat,
                keep_cameras=True,
            )
            add_gripper_tcp(spec, side)
            spec.add_exclude(
                bodyname1=f"{side}_wrist_roll_link",
                bodyname2=f"{side}/dm_{side}_gripper_base",
            )
            wrist = spec.body(f"{side}_wrist_pitch_link")
            wrist.add_site(
                name=f"{side}_hand_site",
                size=[0.004, 0.004, 0.004],
                rgba=[0, 0, 0, 0],
            )
            spec.add_exclude(
                bodyname1="base_link", bodyname2=f"{side}_shoulder_pitch_link"
            )
            spec.add_exclude(
                bodyname1=f"{side}_wrist_roll_link",
                bodyname2=f"{side}_wrist_pitch_link",
            )
        for geom in spec.geoms:
            if geom.name.startswith(("left/", "right/")) and (
                geom.contype or geom.conaffinity
            ):
                geom.group = 3
        for actuator in spec.actuators:
            if actuator.name not in robot.JOINT_KPKD:
                continue
            position_gains[actuator.name] = [
                float(-parameter * actuator.gear[0] ** 2)
                for parameter in actuator.biasprm[1:3]
            ]
            actuator.gainprm[:] = 0
            actuator.gainprm[0] = 1
            actuator.biasprm[:] = 0
            actuator.biastype = mujoco.mjtBias.mjBIAS_NONE
            actuator.ctrlrange = actuator.forcerange
            actuator.ctrllimited = 1
        captured.append(spec.copy())

    model = load_model(
        robot.SCENE_XML, max_hull_vertices=64, configure=configure, floor_collision=True
    )
    SPECS[id(model)] = captured[0]
    return model, position_gains


def export():
    root = Path(__file__).resolve().parents[2]
    target = root / "public/notebook"
    target.mkdir(parents=True, exist_ok=True)
    model, position_gains = create_model()
    actuator_ids = np.array([model.actuator(name).id for name in position_gains])
    lift = model.actuator("lift").id
    height = 0.22
    hand_a = [
        [model.actuator(f"{side}/dm_{side}_gripper_drive_joint").id]
        for side in ("left", "right")
    ]
    joint_ids = model.actuator_trnid[actuator_ids, 0]
    names = [model.joint(i).name for i in joint_ids]
    limits = model.actuator_forcerange[actuator_ids]
    qadr, dofs = model.jnt_qposadr[joint_ids], model.jnt_dofadr[joint_ids]
    data = mujoco.MjData(model)
    data.joint("lift_joint").qpos[0] = height
    for side, sign in (("left", 1), ("right", -1)):
        data.joint(f"{side}_shoulder_pitch_joint").qpos[0] = -0.4
        data.joint(f"{side}_shoulder_roll_joint").qpos[0] = sign * 0.1
        data.joint(f"{side}_elbow_joint").qpos[0] = 0.8
        data.joint(f"{side}_wrist_yaw_joint").qpos[0] = -sign * WRIST_YAW
    mujoco.mj_forward(model, data)
    name = "shared/lift"
    visual = export_scene(SimpleNamespace(model=model, data=data), name)
    visual["camera"] = {"position": [1.87, 1.57, 1.43], "target": [0.08, 0.72, 0]}
    pack_scenes(RESULTS, root / "public/scenes", {name: visual}, split_meshes=True)
    metadata = {
        "mujoco": mujoco.__version__,
        "dt": model.opt.timestep,
        "home": data.qpos[qadr].tolist(),
        "robotName": robot.NAME,
        "position_gains": [position_gains[name] for name in names],
        "joint_targets": [robot.JOINT_TARGET[name] for name in names],
        "joints": names,
        "gains": [robot.JOINT_KPKD[name] for name in names],
        "lift": {
            "actuator": lift,
            "qadr": int(model.joint("lift_joint").qposadr[0]),
            "home": height,
            "range": model.actuator_ctrlrange[lift].tolist(),
        },
        "wrists": [
            model.body(f"{side}_wrist_pitch_link").id for side in ("left", "right")
        ],
        "grippers": True,
        "end_effector": "gripper",
        "hand_a": hand_a,
        "hand_q": model.jnt_qposadr[model.actuator_trnid[hand_a, 0]].tolist(),
        "hand_limits": model.actuator_ctrlrange[hand_a].tolist(),
        "cameras": {
            model.camera(i).name: {"id": i, "fov": float(model.cam_fovy[i])}
            for i in range(model.ncam)
            if model.camera(i).name
        },
        "sites": {model.site(i).name: i for i in range(model.nsite)},
        "site_bodies": model.site_bodyid.tolist(),
        "site_positions": model.site_pos.tolist(),
        "site_quaternions": model.site_quat.tolist(),
        "render_bodies": list(range(model.nbody)),
        "lower": model.jnt_range[joint_ids, 0].tolist(),
        "upper": model.jnt_range[joint_ids, 1].tolist(),
        "torque_limits": limits.tolist(),
        "qadr": qadr.tolist(),
        "dofs": dofs.tolist(),
        "actuators": actuator_ids.tolist(),
        "groups": {
            bus["key"]: [
                names.index(motor["joint"])
                for motor in bus["motors"]
                if motor["joint"] in names
            ]
            for bus in robot.BUSES
        },
        "source": model_source(robot.SCENE_XML),
    }
    compact(model, target / "physics.mjb")
    (target / "physics.json").write_text(
        json.dumps(metadata, ensure_ascii=False, separators=(",", ":")) + "\n"
    )
    print(f"Notebook model: {model.nq} joints, {model.nbody} bodies")


if __name__ == "__main__":
    export()
