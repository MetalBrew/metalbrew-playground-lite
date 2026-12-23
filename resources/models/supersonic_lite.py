import json
from hashlib import sha256

import mujoco

from core.motion_safety import ArmWorkspace
from core.robots import semi_lv1
from wbc.supersonic_lite.deploy import DT, SuperSonicLite, model_path

from .export import PHYSICS


def export_supersonic_lite():
    model = mujoco.MjModel.from_xml_path(str(semi_lv1.SCENE_XML))
    policy = SuperSonicLite("vr")
    data = mujoco.MjData(model)
    mujoco.mj_kinematics(model, data)
    head = data.body(policy.keypoints[0])
    base = data.body("base_link")
    workspace = ArmWorkspace(
        model, [model.body(name).id for name in policy.keypoints[1:]]
    )
    source = model_path(semi_lv1, "vr").read_bytes()
    chunk_size = 20 * 1024**2
    parts = []
    for offset in range(0, len(source), chunk_size):
        name = f"supersonic-lite-vr-{offset // chunk_size}.bin"
        (PHYSICS / name).write_bytes(source[offset : offset + chunk_size])
        parts.append(f"physics/{name}")
    meta = {
        "joints": policy.names,
        "gains": [semi_lv1.JOINT_KPKD[name] for name in policy.names],
        "force": [model.actuator(name).forcerange.tolist() for name in policy.names],
        "head": [*(head.xpos - base.xpos), *head.xquat],
        "reach": [radius for _, radius in workspace.limits],
        "default": [
            float(model.qpos0[model.joint(name).qposadr[0]]) for name in policy.names
        ],
        "history": policy.inputs["proprio"].shape[0],
        "horizon": policy.horizon,
        "dt": DT,
        "parts": parts,
        "bytes": len(source),
        "sha256": sha256(source).hexdigest(),
    }
    (PHYSICS / "supersonic-lite.json").write_text(json.dumps(meta) + "\n")


if __name__ == "__main__":
    export_supersonic_lite()
