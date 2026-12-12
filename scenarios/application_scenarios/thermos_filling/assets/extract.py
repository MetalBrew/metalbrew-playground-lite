import gzip
import json
import sys
from pathlib import Path

import bpy

kind = sys.argv[sys.argv.index("--") + 1]
groups = {
    "bottle": {"bottle": "flask", "cap": "cup", "stopper": "stopper"},
    "tap": {
        "Cylinder": "flange",
        "Cylinder.004": "spout",
        "Cylinder.007": "lever",
        "Cylinder.001": "badge",
    },
}
origins = {
    "cup": (0, 0, 0.2025),
    "stopper": (0, 0, 0.2033),
    "lever": (0.005, -0.001, 0.078),
    "badge": (0.005, -0.001, 0.078),
}
depsgraph = bpy.context.evaluated_depsgraph_get()
output, indices = {}, {}
for name, part in groups[kind].items():
    original = bpy.data.objects[name]
    for modifier in original.modifiers:
        if modifier.type == "SUBSURF":
            modifier.show_viewport = False
    reduce = original.modifiers.new("Web mesh", "DECIMATE")
    reduce.ratio = 0.5 if kind == "bottle" else 0.55
    evaluated = original.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    mesh.calc_loop_triangles()
    for tri in mesh.loop_triangles:
        material = mesh.materials[tri.material_index].name
        key = f"{part}/{material}"
        group = output.setdefault(key, {"vertices": [], "faces": []})
        lookup = indices.setdefault(key, {})
        face = []
        for vertex in tri.vertices:
            point = evaluated.matrix_world @ mesh.vertices[vertex].co
            point = tuple(
                round(a - b, 6) for a, b in zip(point, origins.get(part, (0, 0, 0)))
            )
            if point not in lookup:
                lookup[point] = len(group["vertices"])
                group["vertices"].append(point)
            face.append(lookup[point])
        if len(set(face)) == 3:
            group["faces"].append(face)
    evaluated.to_mesh_clear()

path = Path(__file__).resolve().parent / f"{kind}.json.gz"
path.write_bytes(
    gzip.compress(json.dumps(output, separators=(",", ":")).encode(), mtime=0)
)
