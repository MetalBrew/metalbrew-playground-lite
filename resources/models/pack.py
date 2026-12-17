import json
import struct
import subprocess
from collections import Counter
from hashlib import sha256
from os.path import relpath
from pathlib import Path

import numpy as np


def pack_scenes(source, destination, manifest, *, split_meshes=False):
    models = destination.parent / "models"
    models.mkdir(exist_ok=True)
    scenes = {}
    counts = Counter()
    for name in manifest:
        with (source / name / "scene.glb").open("rb") as stream:
            stream.read(12)
            size, _ = struct.unpack("<II", stream.read(8))
            document = json.loads(stream.read(size))
            size, _ = struct.unpack("<II", stream.read(8))
            binary = stream.read(size)
        groups = []
        for mesh in document["meshes"]:
            views = sorted(
                {
                    document["accessors"][index]["bufferView"]
                    for primitive in mesh["primitives"]
                    for index in [
                        *primitive["attributes"].values(),
                        primitive["indices"],
                    ]
                }
            )
            data = bytearray()
            offsets = {}
            for index in views:
                view = document["bufferViews"][index]
                data.extend(bytes(-len(data) % 4))
                offsets[index] = len(data)
                start = view.get("byteOffset", 0)
                data.extend(binary[start : start + view["byteLength"]])
            digest = sha256(data).hexdigest()[:24]
            groups.append((digest, bytes(data), offsets))
        counts.update({digest for digest, _, _ in groups})
        scenes[name] = document, binary, groups
    used = set()
    for name, (document, binary, groups) in scenes.items():
        folder = destination / name
        folder.mkdir(parents=True, exist_ok=True)
        buffers = []
        increment = bytearray()
        assigned = set()
        local = set()
        for digest, data, offsets in groups:
            if split_meshes or counts[digest] > 1:
                path = models / f"{digest}.bin"
                used.add(path)
                uri = Path(relpath(path, folder)).as_posix()
            else:
                path = folder / f"{digest}.bin"
                local.add(path)
                uri = path.name
            path.write_bytes(data)
            buffer = len(buffers)
            buffers.append({"uri": uri, "byteLength": len(data)})
            for index, offset in offsets.items():
                assigned.add(index)
                document["bufferViews"][index].update(buffer=buffer, byteOffset=offset)
        for image in document.get("images", []):
            index = image.pop("bufferView")
            view = document["bufferViews"][index]
            start = view.get("byteOffset", 0)
            data = binary[start : start + view["byteLength"]]
            suffix = "png" if image["mimeType"] == "image/png" else "jpg"
            path = models / f"{sha256(data).hexdigest()[:24]}.{suffix}"
            path.write_bytes(data)
            used.add(path)
            image["uri"] = Path(relpath(path, folder)).as_posix()
            assigned.add(index)
        referenced = {
            document["accessors"][index]["bufferView"]
            for mesh in document["meshes"]
            for primitive in mesh["primitives"]
            for index in [*primitive["attributes"].values(), primitive["indices"]]
        }
        for index, view in enumerate(document["bufferViews"]):
            if index not in assigned:
                increment.extend(bytes(-len(increment) % 4))
                start = view.get("byteOffset", 0)
                data = binary[start : start + view["byteLength"]]
                view.update(buffer=-1, byteOffset=len(increment))
                increment.extend(data)
        for view in document["bufferViews"]:
            if view["buffer"] == -1:
                view["buffer"] = len(buffers)
        if increment:
            path = folder / "scene.bin"
            path.write_bytes(increment)
            local.add(path)
            buffers.append({"uri": "scene.bin", "byteLength": len(increment)})
        for path in folder.glob("*.bin"):
            if path not in local:
                path.unlink()
        document["buffers"] = buffers
        keep = sorted(
            referenced
            | {
                a["bufferView"]
                for a in document.get("accessors", [])
                if "bufferView" in a
            }
        )
        remap = {old: new for new, old in enumerate(keep)}
        document["bufferViews"] = [document["bufferViews"][index] for index in keep]
        for accessor in document["accessors"]:
            if "bufferView" in accessor:
                accessor["bufferView"] = remap[accessor["bufferView"]]
        (folder / "scene.gltf").write_text(json.dumps(document, separators=(",", ":")))
        bounds = np.array(manifest[name]["bounds"])
        center = bounds.mean(axis=0)
        direction = np.array([1, 0.65, 1.15])
        position = (
            center
            + direction
            / np.linalg.norm(direction)
            * np.linalg.norm(bounds[1] - bounds[0])
            / 2
            * 3.1
        )
        resources = [f"scenes/{name}/scene.gltf"]
        resources.extend(
            str(
                (folder / item["uri"])
                .resolve()
                .relative_to(destination.parent.resolve())
            )
            for item in [*buffers, *document.get("images", [])]
        )
        config = {
            "resources": list(dict.fromkeys(resources)),
            "camera": manifest[name].get(
                "camera", {"position": position.tolist(), "target": center.tolist()}
            ),
            "preview": f"scenes/{name}/preview.webp",
        }
        (folder / "scene.json").write_text(
            json.dumps(config, separators=(",", ":")) + "\n"
        )
    for path in destination.rglob("scene.gltf"):
        document = json.loads(path.read_text())
        used.update(
            (path.parent / item["uri"]).resolve()
            for item in [*document["buffers"], *document.get("images", [])]
            if "uri" in item
        )
    for path in models.iterdir():
        if path.resolve() not in used:
            path.unlink()
    subprocess.run(
        ["node", str(Path(__file__).with_name("compress-models.mjs"))], check=True
    )


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    source = root / "tmp/export"
    manifest = {
        path.parent.relative_to(source).as_posix(): json.loads(path.read_text())
        for path in source.rglob("scene.json")
    }
    pack_scenes(source, root / "public/scenes", manifest)
