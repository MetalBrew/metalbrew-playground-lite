import json
import posixpath
from pathlib import Path

import mujoco
import numpy as np
from high_five_physics import dynamics_metadata, make_model
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation, Slerp

PUBLIC = Path(__file__).resolve().parents[1] / "public"
SOURCE = PUBLIC / "scenes/D01_motion_generation"
OUTPUT = PUBLIC / "scenes/D04_high_five"
HALF_SPACING = 0.39
HALF_CYCLE = 2.4
REACH_TIME = 0.85
REACH_SAMPLES = 34
PALM_LEAN = 20.6
PRESS_LEAN = 3.4
OPEN_HAND = {
    "thumb_cmc_flex": -0.25,
    "index_finger_mcp_flex": -0.14,
    "middle_finger_mcp_flex": -0.105,
    "ring_finger_mcp_flex": -0.13,
    "pinky_mcp_flex": -0.135,
}


def palm_contact(model, data, side):
    prefix = f"{side}/{side[0]}_"
    palm = model.body(prefix + "wrist").id
    lean = np.deg2rad(PALM_LEAN)
    sign = 1 if side == "right" else -1
    normal = np.array([0, sign * np.cos(lean), -np.sin(lean)])
    surface = []
    for pad_name in (
        "thenar_cover",
        "palm_index_cover",
        "palm_middle_cover",
        "palm_ring_cover",
    ):
        pad = model.body(prefix + pad_name)
        geom = next(
            g
            for g in range(pad.geomadr[0], pad.geomadr[0] + pad.geomnum[0])
            if model.geom_type[g] == mujoco.mjtGeom.mjGEOM_MESH
        )
        mesh = model.geom_dataid[geom]
        start = model.mesh_vertadr[mesh]
        vertices = model.mesh_vert[start : start + model.mesh_vertnum[mesh]]
        world = vertices @ data.geom_xmat[geom].reshape(3, 3).T + data.geom_xpos[geom]
        local = (world - data.xpos[palm]) @ data.xmat[palm].reshape(3, 3)
        surface.append(local[np.argmax(local @ normal)])
    center = np.mean(surface, axis=0)
    plane = np.max(surface @ normal)
    return palm, center + normal * (plane - center @ normal)


def arm_motion(model, metadata, side):
    data = mujoco.MjData(model)
    data.qpos[:] = metadata["initial"]["qpos"]
    mujoco.mj_forward(model, data)
    palm, pad = palm_contact(model, data, side)
    joints = np.array(
        [
            model.joint(metadata["robot"]["joint_names"][column]).id
            for column in metadata["robot"]["groups"][f"{side}_arm"]
        ]
    )
    qpos = model.jnt_qposadr[joints]
    seed = data.qpos[qpos].copy()
    sign = 1 if side == "right" else -1
    upright = Rotation.from_matrix([[0, sign, 0], [sign, 0, 0], [0, 0, -1]])
    ready = Rotation.from_euler("zy", [sign * 33, 50], degrees=True) * upright
    meeting = Rotation.from_euler("y", PALM_LEAN + PRESS_LEAN, degrees=True) * upright
    rotation = Slerp([0, 1], Rotation.concatenate([ready, meeting]))
    start = np.array([0.25, -sign * 0.255, 1.0])
    contact = np.array([HALF_SPACING + 0.010, -sign * 0.235 + 0.0035, 1.21])
    angles = []

    def error(q, position, orientation, previous):
        data.qpos[qpos] = q
        mujoco.mj_kinematics(model, data)
        current = Rotation.from_matrix(data.xmat[palm].reshape(3, 3))
        actual = data.xpos[palm] + current.apply(pad)
        return np.r_[
            actual - position,
            0.17 * (orientation * current.inv()).as_rotvec(),
            0.001 * (q - previous),
        ]

    for t in np.linspace(0, 1, REACH_SAMPLES + 1):
        reach = t**3 * (10 - 15 * t + 6 * t * t)
        lift = 4 * reach * (1 - reach)
        position = (
            start
            + reach * (contact - start)
            + lift * np.array([0, -sign * 0.015, 0.025])
        )
        args = (position, rotation(reach), seed)
        result = least_squares(
            error,
            seed,
            args=args,
            bounds=model.jnt_range[joints].T,
            gtol=1e-10,
            ftol=1e-10,
            xtol=1e-10,
        )
        residual = error(result.x, *args)
        if (
            np.linalg.norm(residual[:3]) > 0.0001
            or np.linalg.norm(residual[3:6]) > 0.0002
        ):
            raise ValueError(f"{side} arm missed its palm target at t={t}")
        seed = result.x
        angles.append(seed)
    return joints, np.array(angles)


def partner_finish(document, shell_material):
    materials = document["materials"]
    silver = materials[shell_material]
    teal = len(materials)
    materials.append(
        {
            **silver,
            "name": "Teal enamel",
            "pbrMetallicRoughness": {
                **silver["pbrMetallicRoughness"],
                "baseColorFactor": [0.075, 0.255, 0.245, 1],
                "metallicFactor": 0.35,
            },
        }
    )
    meshes = document["meshes"]
    variants = {}
    for index, mesh in enumerate(meshes.copy()):
        primitives = mesh["primitives"]
        if any(p["material"] == shell_material for p in primitives):
            variants[index] = len(meshes)
            meshes.append(
                {
                    **mesh,
                    "primitives": [
                        {**p, "material": teal}
                        if p["material"] == shell_material
                        else p
                        for p in primitives
                    ],
                }
            )
    return variants


def make_scene(model, document):
    source_nodes = document["nodes"]
    nodes = [{**source_nodes[0], "children": []}]
    document["nodes"] = nodes
    document["scenes"] = [{"nodes": [0]}]
    bodies = {
        n["extras"]["mujoco_body"]: n
        for n in source_nodes
        if "mujoco_body" in n.get("extras", {})
    }
    base_geom = source_nodes[bodies[model.body("base_link").id]["children"][0]]
    silver = document["meshes"][base_geom["mesh"]]["primitives"][0]["material"]
    partner_meshes = partner_finish(document, silver)
    for name, origin, yaw in [("A", -HALF_SPACING, 0), ("B", HALF_SPACING, np.pi)]:
        body_nodes = {}
        for body, source in bodies.items():
            index = len(nodes)
            label = source["extras"]["name"].replace("/", "_")
            node = {"name": f"{name}_{label}", "children": []}
            nodes.append(node)
            body_nodes[body] = index
            if body == 0:
                nodes[0]["children"].append(index)
                node["translation"] = [origin, 0, 0]
                node["rotation"] = Rotation.from_euler("z", yaw).as_quat().tolist()
            else:
                nodes[body_nodes[model.body_parentid[body]]]["children"].append(index)
                node["translation"] = model.body_pos[body].tolist()
                node["rotation"] = np.roll(model.body_quat[body], -1).tolist()
            seen = set()
            for child in source.get("children", []):
                geom_node = source_nodes[child]
                geom = geom_node["extras"]["mujoco_geom"]
                mesh = model.geom_dataid[geom]
                if (
                    mesh >= 0
                    and model.mesh(mesh).name.endswith("_wrist_camera_bracket")
                ) or label.endswith("_wrist_camera_link"):
                    continue
                shape = (geom_node["mesh"], tuple(geom_node.get("matrix", [])))
                if shape in seen:
                    continue
                seen.add(shape)
                node["children"].append(len(nodes))
                mesh_index = geom_node["mesh"]
                if name == "B":
                    mesh_index = partner_meshes.get(mesh_index, mesh_index)
                nodes.append({"mesh": mesh_index, "matrix": geom_node["matrix"]})

    for node in nodes:
        if node.get("children") == []:
            del node["children"]


def main():
    model = mujoco.MjModel.from_binary_path(str(SOURCE / "physics.mjb"))
    metadata = json.loads((SOURCE / "physics.json").read_text())
    document = json.loads((SOURCE / "scene.gltf").read_text())
    motion = {side: arm_motion(model, metadata, side) for side in ("left", "right")}
    make_scene(model, document)
    dynamics, joints, geoms = make_model(model, OPEN_HAND, HALF_SPACING)
    settings = dynamics_metadata(
        dynamics,
        joints,
        geoms,
        model,
        motion,
        np.linspace(0, REACH_TIME, REACH_SAMPLES + 1),
        HALF_CYCLE,
    )
    folder = OUTPUT.relative_to(PUBLIC).as_posix()
    paths = [f"{folder}/scene.gltf"] + [
        posixpath.normpath(f"{folder}/{buffer['uri']}")
        for buffer in document["buffers"]
        if "uri" in buffer
    ]
    manifest = {
        "resources": list(dict.fromkeys(paths)),
        "camera": {"position": [0.64, 1.56, 1.75], "target": [0, 1.02, 0]},
        "detailCamera": {"position": [0.25, 1.49, 0.82], "target": [0, 1.185, 0]},
        "preview": f"{folder}/preview.webp",
        "previewTime": HALF_CYCLE / 2,
    }
    OUTPUT.mkdir(parents=True, exist_ok=True)
    mujoco.mj_saveModel(dynamics, str(OUTPUT / "dynamics.mjb"))
    (OUTPUT / "dynamics.json").write_text(json.dumps(settings, separators=(",", ":")))
    (OUTPUT / "scene.gltf").write_text(json.dumps(document, separators=(",", ":")))
    (OUTPUT / "scene.json").write_text(json.dumps(manifest, separators=(",", ":")))


if __name__ == "__main__":
    main()
