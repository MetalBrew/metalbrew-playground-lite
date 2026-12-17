import argparse
import copy
import json
import struct
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path)
args = parser.parse_args()
source = args.source.read_bytes()
length = struct.unpack_from("<I", source, 12)[0]
data = json.loads(source[20 : 20 + length])
binary = source[28 + length :]
mesh = copy.deepcopy(data["meshes"][17])
material = copy.deepcopy(data["materials"][17])
accessors = sorted(
    {
        index
        for primitive in mesh["primitives"]
        for index in [*primitive["attributes"].values(), primitive["indices"]]
    }
)
textures = [34, 35]
images = [data["textures"][index]["source"] for index in textures]
accessor_map = {value: index for index, value in enumerate(accessors)}
node: dict[str, Any] = {"name": "cool-emoji", "mesh": 0}
output: dict[str, Any] = {
    "asset": {
        "version": "2.0",
        "generator": "MetalBrew Lite: selected sunglasses emoji",
        "copyright": "Emojis Pack by Roberto Domínguez (vmmaniac), CC BY 4.0",
    },
    "extensionsUsed": data.get("extensionsUsed", []),
    "scene": 0,
    "scenes": [{"nodes": [0]}],
    "nodes": [node],
    "meshes": [mesh],
    "materials": [material],
    "accessors": [copy.deepcopy(data["accessors"][index]) for index in accessors],
    "textures": [copy.deepcopy(data["textures"][index]) for index in textures],
    "images": [copy.deepcopy(data["images"][index]) for index in images],
    "samplers": data.get("samplers", []),
    "bufferViews": [],
    "extras": {
        "source": "https://sketchfab.com/3d-models/emojis-pack-a52508cd240847ad9661afe34f165f10",
        "author": "Roberto Domínguez (vmmaniac)",
        "license": "https://creativecommons.org/licenses/by/4.0/",
        "changes": "Selected sunglasses emoji; centered, oriented and scaled to 0.32m.",
    },
}
for primitive in mesh["primitives"]:
    primitive["attributes"] = {
        name: accessor_map[index] for name, index in primitive["attributes"].items()
    }
    primitive["indices"] = accessor_map[primitive["indices"]]
    primitive["material"] = 0
material["pbrMetallicRoughness"]["baseColorTexture"]["index"] = 0
material["pbrMetallicRoughness"]["metallicRoughnessTexture"]["index"] = 1
for index, texture in enumerate(output["textures"]):
    texture["source"] = index
payload = bytearray()


def append_view(chunk, target=None):
    payload.extend(b"\0" * ((-len(payload)) % 4))
    view = {"buffer": 0, "byteOffset": len(payload), "byteLength": len(chunk)}
    if target:
        view["target"] = target
    output["bufferViews"].append(view)
    payload.extend(chunk)
    return len(output["bufferViews"]) - 1


for accessor in output["accessors"]:
    view = data["bufferViews"][accessor["bufferView"]]
    components = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[accessor["type"]]
    size = {5123: 2, 5125: 4, 5126: 4}[accessor["componentType"]] * components
    stride = view.get("byteStride", size)
    offset = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    chunk = b"".join(
        binary[offset + index * stride : offset + index * stride + size]
        for index in range(accessor["count"])
    )
    accessor["bufferView"] = append_view(chunk, view.get("target"))
    accessor.pop("byteOffset", None)
for image in output["images"]:
    view = data["bufferViews"][image["bufferView"]]
    offset = view.get("byteOffset", 0)
    image["bufferView"] = append_view(binary[offset : offset + view["byteLength"]])
position = data["accessors"][
    data["meshes"][17]["primitives"][0]["attributes"]["POSITION"]
]
low, high = position["min"], position["max"]
center = [(a + b) / 2 for a, b in zip(low, high, strict=True)]
scale = 0.32 / max(b - a for a, b in zip(low, high, strict=True))
node["matrix"] = [
    -scale,
    0,
    0,
    0,
    0,
    scale,
    0,
    0,
    0,
    0,
    -scale,
    0,
    center[0] * scale,
    -center[1] * scale,
    center[2] * scale,
    1,
]
output["buffers"] = [{"byteLength": len(payload)}]
encoded = json.dumps(output, separators=(",", ":")).encode()
encoded += b" " * ((-len(encoded)) % 4)
payload.extend(b"\0" * ((-len(payload)) % 4))
result = struct.pack("<III", 0x46546C67, 2, 28 + len(encoded) + len(payload))
result += struct.pack("<II", len(encoded), 0x4E4F534A) + encoded
result += struct.pack("<II", len(payload), 0x004E4942) + payload
path = ROOT / "public/xr/emoji-cool.glb"
path.write_bytes(result)
print(path, len(result))
