"""Separate shared robot definitions from editable scene MJCF."""

from pathlib import Path
from xml.etree import ElementTree as ET

root = Path(__file__).resolve().parents[2]
library = root / "src/notebook/templates"


def model_dir(key):
    owner, _, model = key.partition("/")
    return root / "src/scenes" / owner / "models" / model


def write_xml(path, node):
    path.parent.mkdir(exist_ok=True, parents=True)
    ET.indent(node)
    path.write_text(ET.tostring(node, encoding="unicode").strip() + "\n")


def package_model(tree, name, model):
    scene = name.removesuffix("/hand")
    variant = "hand" if name.endswith("/hand") else ""
    directory = model_dir(scene)
    if name == "lift":
        write_xml(library / "lift.xml", tree)
        return
    for i, actuator in enumerate(tree.findall("actuator/*")):
        if actuator.get("biasprm"):
            actuator.set(
                "biasprm", " ".join(f"{x:.12g}" for x in model.actuator_biasprm[i, :3])
            )
    world = tree.find("worldbody")
    geoms = [
        geom for body in [world, *world.iter("body")] for geom in body.findall("geom")
    ]
    if len(geoms) != model.ngeom:
        raise ValueError(f"Geometry count mismatch for {name}")
    for i, geom in enumerate(geoms):
        if (geom.get("name") or "") != model.geom(i).name:
            raise ValueError(f"Geometry order mismatch in {name} at {i}")
        if int(geom.get("conaffinity", 1)) != model.geom_conaffinity[i]:
            geom.set("conaffinity", str(model.geom_conaffinity[i]))

    robot = tree.find("worldbody/body[@name='base_link']")
    if robot is not None:
        key = "hand" if variant else "gripper"
        source = library / f"robot/{key}.xml"
        if not source.exists():
            raise ValueError(f"Missing robot source {source}")
        ref = ET.parse(source).getroot()
        reference = {body.get("name"): body for body in ref.iter("body")}

        def factor(parent, body):
            label = body.get("name")
            default = reference.get(label)
            if default is None:
                return
            body.tail = default.tail = None
            ET.indent(body)
            ET.indent(default)
            if len(ET.tostring(body)) > 1500 and ET.tostring(body) == ET.tostring(
                default
            ):
                path = f"/assets/models/robot/{key}.xml"
                if body is not robot:
                    path += "#" + label
                parent.insert(
                    list(parent).index(body), ET.Element("include", file=path)
                )
                parent.remove(body)
            else:
                for child in body.findall("body"):
                    factor(body, child)

        factor(tree.find("worldbody"), robot)
    write_xml(directory / variant / "world.xml", tree)
