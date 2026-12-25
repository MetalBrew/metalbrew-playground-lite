"""Separate shared robot definitions from editable scene MJCF."""

from functools import cache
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


def package_model(tree, name, model, scene=None):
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

    if scene is None:
        # Templates contain only the freely placeable mechanism. Control is provided by the worker.
        for node in list(tree):
            if node.tag not in (
                "worldbody",
                "asset",
                "default",
                "contact",
                "equality",
                "actuator",
                "sensor",
                "tendon",
            ):
                tree.remove(node)
        for node in list(world):
            if node.get("name") not in ("base_link", "lift_mast"):
                world.remove(node)
        for section in ("equality", "actuator"):
            group = tree.find(section)
            if group is None:
                continue
            for node in list(group):
                joint = node.get("joint", "")
                if node.get("name", "").startswith("motion/") or (
                    joint and "/" not in joint and joint != "lift_joint"
                ):
                    group.remove(node)
        path = (
            library / "lift.xml"
            if name == "lift"
            else library / "robot" / f"{name}.xml"
        )
        write_xml(path, tree)
        return
    environment(tree, model_dir(name), scene)


def environment(tree, directory, scene):
    # Keep environment constraints and task mounts, never a second robot definition.
    world = tree.find("worldbody")
    robot = world.find("body[@name='base_link']")
    names = {node.get("name") for node in robot.iter() if node.get("name")}
    mounts = ET.Element("mounts")
    for node in robot.iter("body"):
        parent = node.get("name")
        for child in list(node):
            name = child.get("name", "")
            if name.startswith("held/") and child.tag == "body":
                attach = ET.SubElement(
                    mounts, "attach", body=parent, exclude="siblings"
                )
                attach.append(child)
                node.remove(child)
            elif child.tag == "geom" and name and name not in robot_geoms():
                ET.SubElement(mounts, "attach", body=parent).append(child)
            elif name == "lift_plinth" and child.get("size") != robot_geoms()[name].get(
                "size"
            ):
                ET.SubElement(
                    mounts,
                    "set",
                    geom=name,
                    size=child.get("size"),
                    pos=child.get("pos"),
                )
        if parent in ("head_yaw_link", "head_pitch_link") and node.get("quat"):
            ET.SubElement(mounts, "set", body=parent, quat=node.get("quat"))
    for section in ("contact", "equality", "actuator", "sensor", "tendon"):
        group = tree.find(section)
        if group is None:
            continue
        for link in list(group):
            refs = set(link.attrib.values())
            if not refs.intersection(names):
                continue
            if any(r.startswith("objects/") for r in refs):
                ET.SubElement(mounts, section).append(link)
            group.remove(link)
        if not len(group):
            tree.remove(group)
    world.remove(robot)
    for node in list(world):
        if node.get("name") in ("left_wrist_target", "right_wrist_target"):
            world.remove(node)
    for section in tree.findall("custom"):
        tree.remove(section)
    defaults = tree.find("default")
    for node in defaults.findall("default"):
        if not node.get("class").startswith(("objects/", "held/")):
            defaults.remove(node)
    asset = tree.find("asset")
    if not len(asset):
        tree.remove(asset)
    options = tree.find("option")
    if options.get("impratio") == "5":
        options.attrib.pop("impratio")
        options.attrib.pop("cone", None)
    if options.get("cone") == "elliptic":
        options.set("impratio", str(scene.model.opt.impratio))
    options.set("timestep", "0.001")
    options.set("tolerance", "1e-10")
    options.set("solver", "Newton")
    options.set("iterations", "100")
    options.set("integrator", "discrete")
    scene.configure_mounts(mounts)
    path = directory / "mounts.xml"
    if len(mounts):
        write_xml(path, mounts)
    else:
        path.unlink(missing_ok=True)
    write_xml(directory / "world.xml", tree)


@cache
def robot_geoms():
    robot = ET.parse(library / "robot/gripper.xml").find(
        "worldbody/body[@name='base_link']"
    )
    return {g.get("name"): g for g in robot.iter("geom") if g.get("name")}
