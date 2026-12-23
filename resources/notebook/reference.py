"""Build the Lite SDK symbol index and reusable MJCF props from the bundled inputs."""

import ast
import json
from pathlib import Path
from xml.etree import ElementTree as ET

root = Path(__file__).resolve().parents[2]
python = root / "src/python"
target = root / "src/workspace/props"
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
(root / "src/create/symbols.json").write_text(
    json.dumps(symbols, ensure_ascii=False, indent=1) + "\n"
)

world = ET.parse(root / "src/scenes/shared/models/tags/world.xml").find("worldbody")
table = ET.Element("body", name="worktable")
for geom in world.findall("geom"):
    if geom.get("name", "").startswith("objects/table"):
        geom.set("rgba", ".72 .49 .3 1")
        table.append(geom)
ET.ElementTree(table).write(target / "worktable.xml")
