"""Build the Lite SDK symbol index and reusable MJCF props from the bundled inputs."""

import ast
import json
from math import cos, pi, sin
from pathlib import Path
from xml.etree import ElementTree as ET

root = Path(__file__).resolve().parents[2]
python = root / "src/python"
target = root / "src/create/reference"
target.mkdir(exist_ok=True)
symbols = []


def index(node, prefix=""):
    for member in node.body:
        if isinstance(member, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            name = prefix + member.name
            signature = (
                name
                if isinstance(member, ast.ClassDef)
                else f"{name}({ast.unparse(member.args)})"
            )
            symbols.append(
                [
                    str(path.relative_to(python)),
                    member.lineno,
                    signature,
                    ast.get_docstring(member) or "",
                ]
            )
            if isinstance(member, ast.ClassDef):
                index(member, name + ".")


for path in sorted((python / "metalbrew_sdk").rglob("*.py")):
    index(ast.parse(path.read_text()))
(target / "symbols.json").write_text(
    json.dumps(symbols, ensure_ascii=False, indent=1) + "\n"
)

# Use the same collision geometry as the compact workcell, including the recessed rim.
world = ET.parse(root / "src/notebook/templates/table.xml").find("worldbody")
table = ET.Element("body", name="worktable")
for geom in world.findall("geom"):
    if geom.get("name", "").startswith("objects/table"):
        geom.set("rgba", ".72 .49 .3 1")
        table.append(geom)
ET.ElementTree(table).write(target / "worktable.xml")
for name in ("cylinder", "pad"):
    body = world.find(f"body[@name='objects/{name}']")
    body.set("name", name)
    body.tail = None
    for geom in body.findall("geom[@contype='0']"):
        body.remove(geom)
    ET.ElementTree(body).write(target / f"{name}.xml")

constants = {}
for stmt in ast.parse(
    (root / "resources/scenes/D02_roboapi/assets.py").read_text()
).body:
    if isinstance(stmt, ast.Assign) and stmt.targets[0].id in {
        "CUBES",
        "CUBE_EDGE",
        "BASKET_CENTER",
        "BASKET_RADIUS",
        "SURFACE",
    }:
        constants[stmt.targets[0].id] = ast.literal_eval(stmt.value)


def prop(name, xy, color):
    x, y = xy
    body = ET.Element("body", name=name, pos=f"{x} {y} {constants['SURFACE'] + 0.001}")
    ET.SubElement(body, "freejoint")
    return body, {"contype": "256", "conaffinity": "511", "rgba": color}


for slug, _, xy, rgba in constants["CUBES"]:
    body, props = prop(slug, xy, rgba)
    half = constants["CUBE_EDGE"] / 2
    ET.SubElement(
        body,
        "geom",
        type="box",
        size=f"{half} {half} {half}",
        pos=f"0 0 {half}",
        mass=".025",
        condim="4",
        friction="1.5 .01 .001",
        solref=".006 1",
        **props,
    )
    ET.ElementTree(body).write(target / f"{slug}.xml")
basket, props = prop("basket", constants["BASKET_CENTER"], ".03 .43 .42 1")
ET.SubElement(
    basket,
    "geom",
    type="cylinder",
    size=".060 .003",
    pos="0 0 .003",
    mass=".044",
    **props,
)
for i in range(16):
    a, r = pi * i / 8, constants["BASKET_RADIUS"]
    ET.SubElement(
        basket,
        "geom",
        type="box",
        size=".003 .012 .024",
        pos=f"{r * cos(a)} {r * sin(a)} .023",
        euler=f"0 0 {a}",
        mass=".001",
        **props,
    )
ET.indent(basket)
ET.ElementTree(basket).write(target / "basket.xml")
