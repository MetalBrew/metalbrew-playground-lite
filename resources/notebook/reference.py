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
                {
                    "path": "/sdk/" + path.relative_to(python).as_posix(),
                    "line": member.lineno,
                    "signature": signature,
                    "doc": ast.get_docstring(member) or "",
                }
            )
            if isinstance(member, ast.ClassDef):
                index(member, name + ".")


for package in ("metalbrew_sdk", "metalbrew_playground"):
    for path in sorted((python / package).rglob("*.py")):
        index(ast.parse(path.read_text()))
(python / "index.jsonl").write_text(
    "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in symbols)
)

world = ET.parse(root / "src/scenes/shared/models/tags/world.xml").find("worldbody")
table = ET.Element("body", name="worktable")
for geom in world.findall("geom"):
    if geom.get("name", "").startswith("objects/table"):
        geom.set("rgba", ".72 .49 .3 1")
        table.append(geom)
ET.ElementTree(table).write(target / "worktable.xml")
