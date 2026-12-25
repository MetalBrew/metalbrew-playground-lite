"""Export the same compact robot spec used by the browser, without visual assets."""

import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

import mujoco

from playground_lite.resources.models import export as models
from playground_lite.resources.notebook import model as lift
from playground_lite.resources.notebook.workspace import (
    model_dir,
    package_model,
    write_xml,
)

root = Path(__file__).resolve().parents[2]
target = root / "src/notebook/templates"
target.mkdir(exist_ok=True)


def split_meshes(tree, target, environment):
    """Store each robot, tool and scene mesh set once, shared by name."""
    asset = tree.find("asset")
    if asset is None:
        return
    groups = {}
    for mesh in asset.findall("mesh"):
        key = mesh.get("name")
        if key.startswith(("left/", "right/")):
            group = "gripper" if "/dm_" in key else "hand"
        elif key.startswith(("objects/", "held/")):
            group = environment
        else:
            group = "body"
        asset.remove(mesh)
        if environment is None or group == environment:
            groups.setdefault(group, []).append(mesh)
    for group, rows in groups.items():
        node = ET.Element("mujocoinclude")
        node.extend(sorted(rows, key=lambda mesh: mesh.get("name")))
        if group == environment:
            for mesh in rows:
                if mesh.get("file"):
                    mesh.set("file", "assets/" + mesh.get("file"))
            write_xml(model_dir(group) / "meshes.xml", node)
            ET.SubElement(asset, "include", file="meshes.xml")
        else:
            write_xml(target / "meshes" / f"{group}.xml", node)
            ET.SubElement(asset, "include", file=f"/assets/models/meshes/{group}.xml")


def template(model, name, scene=None):
    with TemporaryDirectory() as temp:
        compiled, spec = models.compact(
            model,
            Path(temp) / "robot.mjb",
            getattr(scene, "ray_meshes", ()),
            getattr(scene, "excluded_bodies", ()),
        )
        tree = ET.fromstring(spec.to_xml())
        for key in ("meshdir", "texturedir", "assetdir"):
            tree.find("compiler").attrib.pop(key, None)
        for mesh in tree.findall("./asset/mesh[@file]"):
            mesh.set("file", Path(mesh.get("file")).name)
        xml = ET.tostring(tree, encoding="unicode")
        owner, _, key = name.partition("/")
        assets = {
            mesh.get("file"): (
                root
                / "src/scenes"
                / owner
                / "build"
                / key
                / "assets"
                / mesh.get("file")
            ).read_bytes()
            for mesh in tree.findall("./asset/mesh[@file]")
        }
        check = mujoco.MjModel.from_xml_string(xml, assets=assets)
        assert (check.nq, check.ngeom) == (compiled.nq, compiled.ngeom)
        published = models.runtime(name) / "physics.mjb"
        if published.exists():
            model = mujoco.MjModel.from_binary_path(str(published))
            if (model.nq, model.ngeom, model.nu) != (check.nq, check.ngeom, check.nu):
                raise ValueError(
                    f"{name} differs from {published}. Regenerate the scene assets first."
                )
        else:
            model = compiled
        split_meshes(tree, target, name if scene else None)
        package_model(tree, name, model, scene)
        if scene:
            path = model_dir(name) / "poses.json"
            if hasattr(scene, "poses"):
                models.save("poses", scene.poses, target=path.parent)
            else:
                path.unlink(missing_ok=True)


if __name__ == "__main__":
    mujoco.MjSpec.compile = models.capture_spec
    if not sys.argv[1:]:
        template(lift.create_model()[0], "lift")
        tools = {}
        for tool in ("gripper", "hand"):
            reference = models.robot_reference(tool == "gripper")
            template(reference, tool)
            key = models.REFERENCE_MODEL if tool == "gripper" else models.HAND_MODEL
            robot = models.build_scene(key)
            try:
                tools[tool] = models.clean(
                    {
                        "wrist_offsets": models.wrist_offsets(robot),
                        "speed": robot.joint_speed[: len(robot.controlled_q)],
                    }
                )
            finally:
                robot.close()
        (target / "tools.json").write_text(
            json.dumps(tools, separators=(",", ":")) + "\n"
        )
    for name in sys.argv[1:] or models.workspace_models():
        scene = models.build_scene(name)
        try:
            template(scene.model, name, scene)
        finally:
            scene.close()
