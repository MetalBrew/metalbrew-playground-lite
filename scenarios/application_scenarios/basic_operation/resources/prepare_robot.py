import hashlib
import json
from typing import cast

import mujoco
import numpy as np
import trimesh

from core.process import ROBOT_ROOT
from core.robots.eef import GRIPPER_ASSET_DIR, LV1_EEF_ASSET_DIR
from core.robots.semi_lv1 import ASSET_DIR

ASSETS = LV1_EEF_ASSET_DIR


def main():
    ASSETS.mkdir(exist_ok=True)
    links_path = ASSET_DIR / "tools/links.json"
    parts_path = ASSET_DIR / "tools/Semi_MetalBrew_LV1.json"
    links = json.loads(links_path.read_text())["links"]
    parts = json.loads(parts_path.read_text())["nodes"]
    sources = [links_path, parts_path]
    output = {}
    for side in ("left", "right"):
        name = f"{side}_wrist_pitch_link"
        path = ASSET_DIR / "meshes" / f"{name}.STL"
        sources.append(path)
        source = trimesh.load_mesh(path)
        mesh = max(
            (
                part
                for part in source.split(only_watertight=False, repair=False)
                if part.bounds[1, 0] < 0.065
            ),
            key=lambda part: len(part.faces),
        )
        source_path = next(
            path for path in links[name]["source_paths"] if "灵巧手连接件" in path
        )
        mass = parts[source_path]["own"]["mass_kg"]
        inertia = mesh.moment_inertia * mass / mesh.volume
        principal, axes = np.linalg.eigh(inertia)
        axes[:, 2] *= np.linalg.det(axes)
        quaternion = np.zeros(4)
        mujoco.mju_mat2Quat(quaternion, axes.ravel())
        (ASSETS / f"{name}.obj").write_text(
            cast(str, mesh.export(file_type="obj")).rstrip() + "\n"
        )
        output[name] = {
            "mass": mass,
            "ipos": (mesh.center_mass + links[name]["mesh_origins"][0]).tolist(),
            "iquat": quaternion.tolist(),
            "inertia": principal.tolist(),
        }
        name = f"dm_{side}_gripper_base"
        path = GRIPPER_ASSET_DIR / "meshes" / side / f"{name}.stl"
        sources.append(path)
        source = trimesh.load_mesh(path)
        mesh = cast(
            trimesh.Trimesh,
            trimesh.util.concatenate(
                [
                    part
                    for part in source.split(only_watertight=False, repair=False)
                    if part.bounds[1, 2] < 0.03
                ]
            ),
        )
        (ASSETS / f"{name}.obj").write_text(
            cast(str, mesh.export(file_type="obj")).rstrip() + "\n"
        )
        output[name] = {
            "mass_ratio": float(mesh.volume / source.volume),
            "ipos": (
                mesh.center_mass + (0, -0.023001 if side == "left" else 0.023001, 0)
            ).tolist(),
            "inertia_per_kg": (mesh.moment_inertia / mesh.volume)[
                (0, 1, 2, 0, 0, 1), (0, 1, 2, 1, 2, 2)
            ].tolist(),
        }
    manifest = {
        "sources": {
            str(path.relative_to(ROBOT_ROOT)): hashlib.sha256(
                path.read_bytes()
            ).hexdigest()
            for path in sources
        },
        "objects": output,
    }
    (ASSETS / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
