import json
from pathlib import Path

import mujoco
import numpy as np

from core.robots import semi_lv1
from playground_lite.resources.models.export import SPECS, compact, model_source
from visualization.runtime import load_model


def export():
    root = Path(__file__).resolve().parents[2]
    target = root / "public/notebook"
    target.mkdir(parents=True, exist_ok=True)
    captured = []
    position_gains = {}

    def configure(spec):
        for geom in spec.geoms:
            if geom.contype & (1 | 8 | 16):
                geom.conaffinity |= 1 | 8 | 16
        for side in ("right", "left"):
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
        for actuator in spec.actuators:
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
        semi_lv1.SCENE_XML, joint_prefix=None, configure=configure, floor_collision=True
    )
    actuator_ids = np.arange(model.nu)
    joint_ids = model.actuator_trnid[:, 0]
    names = [model.joint(i).name for i in joint_ids]
    limits = model.actuator_forcerange
    qadr, dofs = model.jnt_qposadr[joint_ids], model.jnt_dofadr[joint_ids]
    data = mujoco.MjData(model)
    for side in ("right", "left"):
        data.joint(f"{side}_shoulder_pitch_joint").qpos[0] = -0.4
        data.joint(f"{side}_elbow_joint").qpos[0] = 0.8
    mujoco.mj_forward(model, data)
    visual = json.loads((root / "public/scenes/shared/semi-lv1/scene.gltf").read_text())
    bodies = {
        int(node["name"].removeprefix("body_")): model.body(node["extras"]["name"]).id
        for node in visual["nodes"]
        if node.get("name", "").startswith("body_")
    }
    metadata = {
        "mujoco": mujoco.__version__,
        "dt": model.opt.timestep,
        "home": data.qpos[qadr].tolist(),
        "robotName": semi_lv1.NAME,
        "position_gains": [position_gains[name] for name in names],
        "joint_targets": [semi_lv1.JOINT_TARGET[name] for name in names],
        "joints": names,
        "gains": [semi_lv1.JOINT_KPKD[name] for name in names],
        "lift": None,
        "cameras": {
            model.camera(i).name: {"id": i, "fov": float(model.cam_fovy[i])}
            for i in range(model.ncam)
            if model.camera(i).name
        },
        "sites": {model.site(i).name: i for i in range(model.nsite)},
        "site_bodies": model.site_bodyid.tolist(),
        "site_positions": model.site_pos.tolist(),
        "site_quaternions": model.site_quat.tolist(),
        "render_bodies": [bodies[i] for i in range(len(bodies))],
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
            for bus in semi_lv1.BUSES
        },
        "source": model_source(semi_lv1.SCENE_XML),
    }
    SPECS[id(model)] = captured[0]
    compact(model, target / "physics.mjb")
    (target / "physics.json").write_text(
        json.dumps(metadata, ensure_ascii=False, separators=(",", ":")) + "\n"
    )
    print(f"Notebook model: {model.nq} joints, {model.nbody} bodies")


if __name__ == "__main__":
    export()
