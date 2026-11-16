import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco
import numpy as np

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
    root = ET.fromstring("""<mujoco><asset>
      <texture name="grid" type="2d" builtin="checker" rgb1=".48 .58 .61" rgb2=".53 .63 .66" width="128" height="128"/>
      <material name="table" texture="grid" rgba=".48 .60 .64 1" texrepeat="8 6" texuniform="true"/>
    </asset><worldbody>
      <geom name="tabletop" type="box" pos=".42 0 .715" size=".32 .45 .025" material="table"/>
    </worldbody></mujoco>""")
    assets, world = root[0], root[1]
    for x in (0.16, 0.68):
        for y in (-0.39, 0.39):
            ET.SubElement(
                world,
                "geom",
                type="box",
                pos=f"{x} {y} .345",
                size=".025 .025 .345",
                rgba=".36 .43 .49 1",
            )
    contact = {
        "friction": ".8 .01 .001",
        "condim": "4",
        "solref": ".006 1",
        "solimp": ".9 .95 .001 .5 2",
        "contype": "256",
        "conaffinity": "511",
    }
    for geom in world:
        geom.attrib.update(contact)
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
        body.set("pos", f"{position[0]} {position[1]} .742")
        assets.extend(imported)
        world.append(body)
    return mujoco.MjSpec.from_string(ET.tostring(root, encoding="unicode"))
