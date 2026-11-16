import math
from pathlib import Path

import trimesh
from trimesh.visual import TextureVisuals
from trimesh.visual.material import PBRMaterial

ROOT = Path(__file__).resolve().parents[1]
source = trimesh.load_mesh(ROOT / "resources/recorder/Pico4uController.stl")
if not isinstance(source, trimesh.Trimesh):
    raise TypeError("手柄模型必须是三角网格。")
p = source.triangles_center
buttons = ((p[:, 0] + 2.5) ** 2 + (p[:, 1] + 38) ** 2 < 7**2) & (p[:, 2] > 12)
buttons |= ((p[:, 0] - 4) ** 2 + (p[:, 1] + 18) ** 2 < 4.8**2) & (p[:, 2] > 18)
buttons |= ((p[:, 0] - 14) ** 2 + (p[:, 1] + 28) ** 2 < 4.6**2) & (p[:, 2] > 15)
buttons |= (p[:, 0] < -22) & (
    ((p[:, 1] - 11) / 11) ** 2 + ((p[:, 2] - 2) / 12) ** 2 < 1
)
buttons |= (
    (p[:, 0] > 8) & (p[:, 0] < 14) & (p[:, 1] > 3) & (p[:, 1] < 21) & (p[:, 2] > 0)
)
source.vertices = (source.vertices - [-7, 25, -2]) * 0.001
source.apply_transform(
    trimesh.transformations.rotation_matrix(-math.pi / 3, [1, 0, 0])
    @ trimesh.transformations.rotation_matrix(math.pi, [0, 0, 1])
)
scene = trimesh.Scene()
for mask, name, color, faces in [
    (~buttons, "白色哑光外壳", [235, 235, 232, 255], 18000),
    (buttons, "黑色摇杆与按键", [22, 23, 24, 255], 6000),
]:
    part = source.submesh([mask], append=True)
    if not isinstance(part, trimesh.Trimesh):
        raise TypeError("手柄部件必须是三角网格。")
    if len(part.faces) > faces:
        part = part.simplify_quadric_decimation(face_count=faces)
    part.vertex_normals = part.vertex_normals
    part.visual = TextureVisuals(
        material=PBRMaterial(
            name=name, baseColorFactor=color, metallicFactor=0, roughnessFactor=0.85
        )
    )
    scene.add_geometry(part, node_name=name)
output = ROOT / "public/xr/pico4u-controller.glb"
output.write_bytes(scene.export(file_type="glb"))
print(output, output.stat().st_size)
