"""Index only the robot and standard table buffers for the public asset mount."""

import json
from pathlib import Path

root = Path(__file__).resolve().parents[2]
assets = set()
for scene in ("shared/lift", "shared/tabletop", "shared/position", "shared/wuji"):
    doc = json.loads(
        (
            root
            / "src/scenes"
            / scene.split("/")[0]
            / "runtime"
            / scene.partition("/")[2]
            / "scene.gltf"
        ).read_text()
    )
    for node in doc["nodes"]:
        extras = node.get("extras", {})
        if not extras.get("robot") and extras.get("name") != "world":
            continue
        for i in node.get("children", []):
            child = doc["nodes"][i]
            if "mesh" not in child:
                continue
            for primitive in doc["meshes"][child["mesh"]]["primitives"]:
                for index in [primitive["indices"], *primitive["attributes"].values()]:
                    view = doc["bufferViews"][doc["accessors"][index]["bufferView"]]
                    buffer = view.get("extensions", {}).get(
                        "EXT_meshopt_compression", view
                    )["buffer"]
                    item = doc["buffers"][buffer]
                    if "uri" in item:
                        assets.add(Path(item["uri"]).name)
                if "material" not in primitive:
                    continue
                material = doc["materials"][primitive["material"]]
                texture = material.get("pbrMetallicRoughness", {}).get(
                    "baseColorTexture"
                )
                if texture:
                    image = doc["images"][doc["textures"][texture["index"]]["source"]]
                    assets.add(Path(image["uri"]).name)
(root / "src/notebook/robot-assets.json").write_text(
    json.dumps(sorted(assets), indent=2) + "\n"
)
