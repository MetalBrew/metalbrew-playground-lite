import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco
import numpy as np

from ..shared.worktable import TABLE_CONTACT, TABLE_TOP, add_worktable

MODEL_ROOT = Path(__file__).resolve().parent / "assets"
OBJECTS = (
    (
        "bottle",
        (0.25, 0.25),
        0.12,
        (-2.95e-05, 5e-07, -2e-05),
    ),
    (
        "mug",
        (0.4, 0),
        0.25,
        (0.000155, 0.0045795, 1.1e-05),
    ),
)


def tabletop_spec():
    root = ET.fromstring("<mujoco><asset/><worldbody/></mujoco>")
    assets, world = root
    contact = {
        key: " ".join(map(str, np.atleast_1d(value)))
        for key, value in TABLE_CONTACT.items()
    }
    for name, position, mass, offset in OBJECTS:
        directory = MODEL_ROOT / name
        source = ET.parse(directory / "model.xml").getroot()
        imported = source.findall("asset")[0]
        body = source.findall("worldbody/body")[0]
        for element in (*imported, *body.iter()):
            for key in ("name", "mesh", "material", "texture"):
                if key in element.attrib:
                    element.set(key, f"{name}/{element.attrib[key]}")
            if "file" in element.attrib:
                element.set("file", str(directory / element.attrib["file"]))
            if element.tag == "mesh":
                element.set("inertia", "convex")
        body.set("name", name)
        body.set("pos", "0 0 0")
        ET.SubElement(body, "freejoint", name=name)
        for geom in body.findall("geom"):
            geom.set(
                "pos",
                " ".join(
                    map(
                        str,
                        np.fromstring(geom.get("pos", "0 0 0"), sep=" ") + offset,
                    )
                ),
            )
            visual = geom.get("contype") == "0" and geom.get("conaffinity") == "0"
            geom.set("group", "1" if visual else "3")
            if visual:
                geom.set("mass", "0")
            else:
                geom.set("density", "1")
                geom.attrib.update(contact)
        probe = ET.Element("mujoco")
        probe.append(imported)
        ET.SubElement(probe, "worldbody").append(body)
        model = mujoco.MjModel.from_xml_string(ET.tostring(probe, encoding="unicode"))
        bid = model.body(name).id
        ET.SubElement(
            body,
            "inertial",
            mass=str(mass),
            pos=" ".join(map(str, model.body_ipos[bid])),
            quat=" ".join(map(str, model.body_iquat[bid])),
            diaginertia=" ".join(
                map(str, model.body_inertia[bid] * mass / model.body_mass[bid])
            ),
        )
        body.set("pos", f"{position[0]} {position[1]} {TABLE_TOP + 0.002}")
        assets.extend(imported)
        world.append(body)
    spec = mujoco.MjSpec.from_string(ET.tostring(root, encoding="unicode"))
    add_worktable(spec, "wood")
    return spec
