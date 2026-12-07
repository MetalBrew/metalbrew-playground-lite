import json
from pathlib import Path
from types import SimpleNamespace

import mujoco
import numpy as np

from core.motion_safety import Collision
from core.robots import semi_lv1
from core.robots.eef import EEF_SPECS
from playground_lite.resources.export import (
    RESULTS,
    SPECS,
    clean,
    collision_metadata,
    compact,
    export_scene,
)
from playground_lite.resources.pack import pack_scenes
from playground_lite.scenarios.application_scenarios.basic_operation.end_effectors import (
    attach_end_effector,
    prepare_end_effector,
)
from visualization.runtime import load_model


def main():
    root = Path(__file__).resolve().parents[2]
    name = "D01_motion_generation"
    target = root / "public/scenes" / name
    target.mkdir(parents=True, exist_ok=True)
    RESULTS.mkdir(parents=True, exist_ok=True)
    captured = []
    hand = EEF_SPECS["wuji_hand2"]
    names = list(semi_lv1.JOINT_TARGET)

    def configure(spec):
        spec.option.timestep = 0.002
        spec.body("base_link").pos[2] = 0.72
        for side in ("left", "right"):
            spec.delete(spec.body(f"{side}_hand_target"))
            mount, asset = prepare_end_effector(spec, hand.type, side)
            quaternion = np.empty(4)
            mujoco.mju_mat2Quat(quaternion, mount[:3, :3].ravel())
            attach_end_effector(
                spec,
                hand.type,
                side,
                asset,
                quaternion=quaternion,
                position=mount[:3, 3],
            )
        finger_names = [
            joint.name
            for joint in spec.joints
            if joint.name.startswith(("left/", "right/"))
        ]
        if len(finger_names) != hand.dof:
            raise ValueError("Studio Wuji Hand 2 joint count differs from the SDK")
        names.extend(finger_names)
        spec.worldbody.add_geom(
            name="studio_pedestal",
            type=mujoco.mjtGeom.mjGEOM_CYLINDER,
            size=(0.075, 0.36, 0),
            pos=(0, 0, 0.36),
            rgba=(0.22, 0.24, 0.24, 1),
            contype=0,
            conaffinity=0,
            group=1,
        )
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
        joint_prefix=("right_", "left_", "waist_", "head_"),
        configure=configure,
    )
    data = mujoco.MjData(model)
    for side, roll in (("left", 0.18), ("right", -0.18)):
        data.joint(f"{side}_shoulder_roll_joint").qpos[0] = roll
    mujoco.mj_forward(model, data)
    joints = np.array([model.joint(joint).id for joint in names])
    qadr, dofs = model.jnt_qposadr[joints], model.jnt_dofadr[joints]
    hands = [
        [
            g
            for g in range(model.ngeom)
            if model.body(model.geom_bodyid[g]).name.startswith(f"{side}/")
        ]
        for side in ("left", "right")
    ]
    collision = Collision(model, dofs, model.opt.timestep, eef_groups=hands)
    SPECS[id(model)] = captured[0]
    compact(model, target / "physics.mjb")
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
        "arm_speed": np.full(len(names), 30.0),
        "motion_eq": [model.equality(f"motion/{joint}").id for joint in names],
        "servo_a": [],
        "hand_a": [],
        "hand_q": [],
        "hand_commands": [],
        "hand_speeds": [],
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
            "version": 2,
            "end_effector": hand.type,
            "units": {"angle": "rad", "time": "s", "length": "m"},
            "coordinates": {"forward": "+X", "left": "+Y", "up": "+Z"},
            "drive": "generate 返回关节参考角度；每列按 joint_names 映射，经限速与碰撞 QP 后更新关节位置等式，再由 MuJoCo 步进。不是电机编号、PWM、力矩或直接修改渲染骨骼。",
            "joint_names": names,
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
                for joint, index in zip(names, joints, strict=True)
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
    result = export_scene(SimpleNamespace(model=model, data=data), name)
    result["camera"] = {"position": [1.70, 1.19, 0.27], "target": [0, 0.89, 0]}
    pack_scenes(RESULTS, root / "public/scenes", {name: result})
    print(f"Studio: {len(names)} joints, MuJoCo {mujoco.__version__}")


if __name__ == "__main__":
    main()
