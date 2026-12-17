import json
from copy import deepcopy
from gzip import compress, decompress
from hashlib import sha256
from os.path import relpath
from pathlib import Path

import mujoco
import numpy as np

from core.robots import semi_lv1


def body_nodes(document):
    return {
        node["extras"]["name"]: node
        for node in document["nodes"]
        if "mujoco_body" in node.get("extras", {})
    }


def validate_robot(reference, target, names, *, articulated=None):
    for name in names:
        a, b = reference.body(name).id, target.body(name).id
        if (
            reference.body(int(reference.body_parentid[a])).name
            != target.body(int(target.body_parentid[b])).name
        ):
            raise ValueError(f"{name}: parent body differs")
        for key in ("body_pos", "body_quat"):
            if name == "base_link" and key == "body_pos":
                continue
            if not np.allclose(
                getattr(reference, key)[a], getattr(target, key)[b], atol=1e-9, rtol=0
            ):
                raise ValueError(f"{name}: {key} differs")
        joints = lambda model, body: {
            model.joint(j).name: j for j in np.flatnonzero(model.jnt_bodyid == body)
        }
        source_model = reference
        source_joints, target_joints = joints(reference, a), joints(target, b)
        if not source_joints and target_joints and articulated is not None:
            source_model = articulated
            source_joints = joints(articulated, articulated.body(name).id)
        if source_joints.keys() != target_joints.keys():
            raise ValueError(f"{name}: joints differ")
        for joint, index in source_joints.items():
            for key in ("jnt_type", "jnt_pos", "jnt_axis", "jnt_range"):
                if not np.allclose(
                    getattr(source_model, key)[index],
                    getattr(target, key)[target_joints[joint]],
                    atol=1e-9,
                    rtol=0,
                ):
                    raise ValueError(f"{joint}: {key} differs")


def compact_document(document):
    meshes = sorted({node["mesh"] for node in document["nodes"] if "mesh" in node})
    accessors, materials = set(), set()
    for index in meshes:
        for primitive in document["meshes"][index]["primitives"]:
            accessors.update(primitive["attributes"].values())
            accessors.add(primitive["indices"])
            materials.add(primitive["material"])
    views = {document["accessors"][a]["bufferView"] for a in accessors}
    buffers = set()
    for index in views:
        view = document["bufferViews"][index]
        buffers.add(view["buffer"])
        buffers.add(view["extensions"]["EXT_meshopt_compression"]["buffer"])
    maps = {}
    for key, indices in (
        ("meshes", meshes),
        ("accessors", accessors),
        ("materials", materials),
        ("bufferViews", views),
        ("buffers", buffers),
    ):
        indices = sorted(indices)
        maps[key] = {old: new for new, old in enumerate(indices)}
        document[key] = [document[key][i] for i in indices]
    for node in document["nodes"]:
        if "mesh" in node:
            node["mesh"] = maps["meshes"][node["mesh"]]
    for mesh in document["meshes"]:
        for primitive in mesh["primitives"]:
            primitive["indices"] = maps["accessors"][primitive["indices"]]
            primitive["attributes"] = {
                key: maps["accessors"][value]
                for key, value in primitive["attributes"].items()
            }
            primitive["material"] = maps["materials"][primitive["material"]]
    for accessor in document["accessors"]:
        accessor["bufferView"] = maps["bufferViews"][accessor["bufferView"]]
    for view in document["bufferViews"]:
        view["buffer"] = maps["buffers"][view["buffer"]]
        extension = view["extensions"]["EXT_meshopt_compression"]
        extension["buffer"] = maps["buffers"][extension["buffer"]]


def replace_visuals(document, source, names, source_folder, target_folder):
    original_bodies, source_bodies = body_nodes(document), body_nodes(source)
    offsets = {
        key: len(document[key])
        for key in ("meshes", "materials", "accessors", "bufferViews", "buffers")
    }
    addition = deepcopy(source)
    for buffer in addition["buffers"]:
        if "uri" in buffer:
            buffer["uri"] = Path(
                relpath(source_folder / buffer["uri"], target_folder)
            ).as_posix()
    for mesh in addition["meshes"]:
        for primitive in mesh["primitives"]:
            primitive["indices"] += offsets["accessors"]
            primitive["attributes"] = {
                key: value + offsets["accessors"]
                for key, value in primitive["attributes"].items()
            }
            primitive["material"] += offsets["materials"]
    for accessor in addition["accessors"]:
        accessor["bufferView"] += offsets["bufferViews"]
    for view in addition["bufferViews"]:
        view["buffer"] += offsets["buffers"]
        view["extensions"]["EXT_meshopt_compression"]["buffer"] += offsets["buffers"]
    for key in offsets:
        document[key].extend(addition[key])
    for name in names:
        target_children = original_bodies[name].get("children", [])
        source_children = source_bodies[name].get("children", [])
        if len(target_children) != len(source_children):
            raise ValueError(f"{name}: visual geometry count differs")
        for a, b in zip(target_children, source_children, strict=True):
            target, original = document["nodes"][a], source["nodes"][b]
            target["mesh"] = original["mesh"] + offsets["meshes"]
            for key in ("matrix", "translation", "rotation", "scale"):
                target.pop(key, None)
                if key in original:
                    target[key] = deepcopy(original[key])
    compact_document(document)


def share_robot_visuals(destination, only=None):
    source_folder = destination / "shared/position"
    source = json.loads((source_folder / "scene.gltf").read_bytes())
    reference = mujoco.MjModel.from_binary_path(str(source_folder / "physics.mjb"))
    robot = mujoco.MjModel.from_xml_path(str(semi_lv1.MODEL_XML))
    names = {robot.body(i).name for i in range(1, robot.nbody)}
    # A camera present only on the target keeps its own visual geometry.
    if "head_camera_link" not in {
        reference.body(i).name for i in range(reference.nbody)
    }:
        names.discard("head_camera_link")
    shared = names - {"base_link"} - {
        f"{side}_wrist_{part}_link"
        for side in ("left", "right")
        for part in ("pitch", "camera")
    }
    updates, versions = {}, {}
    paths = (
        [destination / only / "scene.gltf"]
        if only
        else sorted(destination.rglob("scene.gltf"))
    )
    for path in paths:
        document = json.loads(path.read_bytes())
        if path.parent == source_folder or not names <= body_nodes(document).keys():
            continue
        physics = path.with_name("physics.mjb")
        if not physics.exists():
            continue
        target = mujoco.MjModel.from_binary_path(str(physics))
        validate_robot(reference, target, names, articulated=robot)
        replace_visuals(document, source, shared, source_folder, path.parent)
        packed = json.dumps(document, separators=(",", ":")).encode()
        config_path = path.with_name("scene.json")
        config = json.loads(config_path.read_bytes())
        config["resources"] = list(
            dict.fromkeys(
                [path.relative_to(destination.parent).as_posix()]
                + [
                    str(
                        (path.parent / item["uri"])
                        .resolve()
                        .relative_to(destination.parent.resolve())
                    )
                    for item in [*document["buffers"], *document.get("images", [])]
                    if "uri" in item
                ]
            )
        )
        updates[path] = packed
        updates[config_path] = (
            json.dumps(config, separators=(",", ":")) + "\n"
        ).encode()
        versions[path.parent.relative_to(destination).as_posix()] = (
            sha256(path.read_bytes()).hexdigest()[:16],
            sha256(packed).hexdigest()[:16],
        )
    for path in destination.rglob("xr-demo.mbxr"):
        raw = decompress(path.read_bytes())
        recording = json.loads(raw)
        if recording["model"] not in versions:
            continue
        previous, current = versions[recording["model"]]
        if recording["modelVersion"] != previous:
            raise ValueError(f"{path.parent.name}: recording version differs")
        updates[path] = compress(
            raw.replace(
                f'"modelVersion":"{previous}"'.encode(),
                f'"modelVersion":"{current}"'.encode(),
                1,
            ),
            compresslevel=9,
            mtime=0,
        )
    for path, data in updates.items():
        path.write_bytes(data)
    print(
        f"共享高模机器人：{len(versions)} 个场景，{len(names)} 个刚体坐标及关节校验通过。"
    )


if __name__ == "__main__":
    share_robot_visuals(Path(__file__).resolve().parents[2] / "public/scenes")
