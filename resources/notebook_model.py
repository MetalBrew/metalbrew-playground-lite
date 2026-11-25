import json
from pathlib import Path

import mujoco
import numpy as np

from core.process import ROBOT_ROOT
from core.robots import dual_arm_lv1, semi_lv1
from playground_lite.resources.export import SPECS, compact
from visualization.runtime import load_model


def export(robot, name, prefix, preview):
    root = Path(__file__).resolve().parents[1]
    target = root / "public/notebook"
    target.mkdir(parents=True, exist_ok=True)
    captured = []

    def configure(spec):
        for geom in spec.geoms:
            if geom.contype & (1 | 8 | 16):
                geom.conaffinity |= 1 | 8 | 16
        for side in ("right", "left"):
            spec.add_exclude(
                bodyname1="base_link", bodyname2=f"{side}_shoulder_pitch_link"
            )
            spec.add_exclude(
                bodyname1=f"{side}_wrist_roll_link",
                bodyname2=f"{side}_wrist_pitch_link",
            )
        for actuator in spec.actuators:
            actuator.gainprm[:] = 0
            actuator.gainprm[0] = 1
            actuator.biasprm[:] = 0
            actuator.biastype = mujoco.mjtBias.mjBIAS_NONE
            actuator.ctrlrange = actuator.forcerange
            actuator.ctrllimited = 1
        captured.append(spec.copy())

    model = load_model(robot.SCENE_XML, joint_prefix=prefix, configure=configure)
    limits = model.actuator_forcerange.copy()
    model.actuator_gainprm[:] = 0
    model.actuator_gainprm[:, 0] = 1
    model.actuator_biasprm[:] = 0
    model.actuator_biastype[:] = mujoco.mjtBias.mjBIAS_NONE
    model.actuator_ctrlrange[:] = limits
    model.actuator_ctrllimited[:] = 1
    data = mujoco.MjData(model)
    for side in ("right", "left"):
        if not any(
            model.joint(i).name == f"{side}_elbow_joint" for i in range(model.njnt)
        ):
            continue
        data.joint(f"{side}_shoulder_pitch_joint").qpos[0] = -0.4
        data.joint(f"{side}_elbow_joint").qpos[0] = 0.8
    mujoco.mj_forward(model, data)
    visual = json.loads((root / f"public/scenes/{preview}/scene.gltf").read_text())
    bodies = {
        int(node["name"].removeprefix("body_")): model.body(node["extras"]["name"]).id
        for node in visual["nodes"]
        if node.get("name", "").startswith("body_")
    }
    metadata = {
        "mujoco": mujoco.__version__,
        "dt": model.opt.timestep,
        "home": data.qpos.tolist(),
        "joints": [model.joint(i).name for i in range(model.njnt)],
        "sites": {model.site(i).name: i for i in range(model.nsite)},
        "site_bodies": model.site_bodyid.tolist(),
        "site_positions": model.site_pos.tolist(),
        "site_quaternions": model.site_quat.tolist(),
        "render_bodies": [bodies[i] for i in range(len(bodies))],
        "lower": model.jnt_range[:, 0].tolist(),
        "upper": model.jnt_range[:, 1].tolist(),
        "torque_limits": limits.tolist(),
        "qadr": model.jnt_qposadr.tolist(),
        "dofs": model.jnt_dofadr.tolist(),
        "actuators": [
            int(np.flatnonzero(model.actuator_trnid[:, 0] == i)[0])
            for i in range(model.njnt)
        ],
        "groups": {
            group: [
                i for i in range(model.njnt) if model.joint(i).name.startswith(prefix)
            ]
            for group, prefix in (
                ("right_arm", "right_"),
                ("left_arm", "left_"),
                ("waist", "waist_"),
            )
        },
        "bodies": {model.body(i).name: i for i in range(model.nbody)},
        "source": str(robot.SCENE_XML.relative_to(ROBOT_ROOT)),
    }
    SPECS[id(model)] = captured[0]
    compact(model, target / f"{name}.mjb")
    (target / f"{name}.json").write_text(
        json.dumps(metadata, ensure_ascii=False, separators=(",", ":")) + "\n"
    )
    print(f"Notebook model: {model.nq} joints, {model.nbody} bodies")


if __name__ == "__main__":
    export(dual_arm_lv1, "physics", "right_", "shared_dual_arm")
    export(dual_arm_lv1, "dual-arm-lv1", ("right_", "left_"), "shared_dual_arm")
    export(semi_lv1, "semi-lv1", ("right_", "left_", "waist_"), "shared_semi_lv1")
