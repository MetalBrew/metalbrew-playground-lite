import json
from pathlib import Path
from types import SimpleNamespace

import mujoco
import numpy as np

from core.motion_safety import Collision
from core.robots import semi_lv1
from core.robots.eef import EndEffector
from playground_lite.resources.models.export import (
    RESULTS,
    SPECS,
    clean,
    collision_metadata,
    compact,
    export_scene,
)
from playground_lite.resources.models.lift import mount_lift
from playground_lite.resources.models.pack import pack_scenes
from playground_lite.src.scenes.shared.build.robot.end_effectors import (
    WRIST_YAW,
    attach_end_effector,
    end_effector_geoms,
    prepare_end_effector,
)
from visualization.runtime import load_model


def export(variant, tools):
    root = Path(__file__).resolve().parents[4]
    name = "D01_motion_generation"
    target = root / "src/scenes" / name / "runtime" / variant
    if variant:
        name += "/" + variant
    target.mkdir(parents=True, exist_ok=True)
    RESULTS.mkdir(parents=True, exist_ok=True)
    captured = []
    hand = EndEffector.resolve(tools)
    names = list(semi_lv1.JOINT_TARGET)

    def configure(spec):
        spec.option.timestep = 0.002
        spec.body("base_link").pos[2] = 0.72
        for side, kind in zip(("left", "right"), hand.tools, strict=True):
            spec.delete(spec.body(f"{side}_hand_target"))
            mount, asset = prepare_end_effector(spec, kind, side)
            attach_end_effector(spec, kind, side, asset, mount)
        finger_names = [
            joint.name
            for joint in spec.joints
            if joint.name.startswith(("left/l_", "right/r_"))
            or joint.name.endswith("_gripper_drive_joint")
        ]
        if len(finger_names) != hand.dof:
            raise ValueError("Studio end effector joint count differs from the SDK")
        names.extend(finger_names)
        mount_lift(spec)
        for actuator in list(spec.actuators):
            spec.delete(actuator)
        for joint in names:
            spec.add_equality(
                name=f"motion/{joint}",
                type=mujoco.mjtEq.mjEQ_JOINT,
                objtype=mujoco.mjtObj.mjOBJ_JOINT,
                name1=joint,
                solref=(0.004, 1),
                solimp=(0.999, 0.999, 0.001, 0.5, 2),
            )
        captured.append(spec.copy())

    model = load_model(
        semi_lv1.SCENE_XML,
        max_hull_vertices=64,
        joint_prefix=("right_", "left_", "waist_", "head_"),
        configure=configure,
    )
    data = mujoco.MjData(model)
    for side, sign in (("left", 1), ("right", -1)):
        data.joint(f"{side}_shoulder_roll_joint").qpos[0] = sign * 0.18
        data.joint(f"{side}_wrist_yaw_joint").qpos[0] = -sign * WRIST_YAW
    mujoco.mj_forward(model, data)
    joints = np.array([model.joint(joint).id for joint in names])
    qadr, dofs = model.jnt_qposadr[joints], model.jnt_dofadr[joints]
    collision = Collision(
        model, dofs, model.opt.timestep, eef_groups=end_effector_geoms(model)
    )
    SPECS[id(model)] = captured[0]
    compact(model, target / "physics.mjb")
    axes = [n.split("/")[-1] if n.endswith("_gripper_drive_joint") else n for n in names]
    meta = {
        "name": name,
        "mujoco": mujoco.__version__,
        "dt": model.opt.timestep,
        "initial": {
            key: getattr(data, key).copy()
            for key in ("qpos", "qvel", "mocap_pos", "mocap_quat")
        },
        "controlled_q": qadr,
        "driven_q": qadr,
        "driven_v": dofs,
        "motion_eq": [model.equality(f"motion/{joint}").id for joint in names],
        "servo_a": [],
        "hand_a": [],
        "hand_q": [],
        "hand_commands": [],
        "targets": [],
        "objects": [],
        "object_q": [],
        "object_v": [],
        "skin": [],
        "collision_meta": collision_metadata(
            collision, model, np.full(len(names), 30.0)
        ),
        "collision_masks": {
            key: getattr(collision.model, key)
            for key in (
                "geom_contype",
                "geom_conaffinity",
                "geom_margin",
                "geom_gap",
                "flex_contype",
                "flex_conaffinity",
                "pair_margin",
            )
        },
        "robot": {
            "id": "semi-lv1",
            "version": 1,
            "end_effector": hand.type,
            "units": {"angle": "rad", "time": "s", "length": "m"},
            "coordinates": {"forward": "+X", "left": "+Y", "up": "+Z"},
            "drive": "generate 返回关节参考角度；每列按 joint_names 映射，经限速与碰撞 QP 后更新关节位置等式，再由 MuJoCo 步进。不是电机编号、PWM、力矩或直接修改渲染骨骼。",
            "joint_names": axes,
            "home": data.qpos[qadr],
            "lower": model.jnt_range[joints, 0],
            "upper": model.jnt_range[joints, 1],
            "axes": model.jnt_axis[joints],
            "kinematics": [
                {
                    "name": joint,
                    "body": model.body(model.jnt_bodyid[index]).name,
                    "parent_body": model.body(
                        model.body_parentid[model.jnt_bodyid[index]]
                    ).name,
                    "origin_in_parent": model.body_pos[model.jnt_bodyid[index]],
                    "rotation_in_parent_wxyz": model.body_quat[model.jnt_bodyid[index]],
                    "axis_in_body": model.jnt_axis[index],
                    "axis_at_home_world": data.xaxis[index],
                }
                for joint, index in zip(axes, joints, strict=True)
            ],
            "groups": {
                group: [i for i, joint in enumerate(names) if joint.startswith(prefix)]
                for group, prefix in (
                    ("right_arm", "right_"),
                    ("left_arm", "left_"),
                    ("waist", "waist_"),
                    ("head", "head_"),
                    ("left_hand", "left/"),
                    ("right_hand", "right/"),
                )
            },
        },
    }
    (target / "physics.json").write_text(
        json.dumps(clean(meta), ensure_ascii=False, separators=(",", ":")) + "\n"
    )
    result = export_scene(
        SimpleNamespace(
            model=model, data=data, hidden_bodies=(), hidden_geoms=(), render_flex=False
        ),
        name,
    )
    result["camera"] = {"position": [1.70, 1.19, 0.27], "target": [0, 0.89, 0]}
    print(f"{name}: {len(names)} joints, MuJoCo {mujoco.__version__}")
    return name, result


if __name__ == "__main__":
    variants = (
        ("gripper", "gripper"),
        ("left-gripper", "gripper,wuji2"),
        ("right-gripper", "wuji2,gripper"),
        ("", "wuji2"),
    )
    pack_scenes(RESULTS, dict(export(*item) for item in variants), split_meshes=True)
