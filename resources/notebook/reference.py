import ast
import json
import shutil
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

root = Path(__file__).resolve().parents[2]
sdk = root / "src/sdk"
(wheel,) = Path(__file__).parent.glob("metalbrew-*-emscripten_wasm32.whl")
parts = wheel.name.split("-")
if sdk.exists():
    shutil.rmtree(sdk)
with ZipFile(wheel) as archive:
    for entry in archive.namelist():
        if entry.endswith(".py"):
            archive.extract(entry, sdk)
build = {
    "version": parts[1],
    "build": parts[2] if len(parts) == 6 else None,
    "wheel": wheel.name,
    "sha256": sha256(wheel.read_bytes()).hexdigest(),
}
(sdk / "build.json").write_text(json.dumps(build) + "\n")

target = root / "src/workspace/props"
target.mkdir(exist_ok=True)
symbols = []


def index(node, prefix=""):
    for member in node.body:
        if isinstance(member, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            name = prefix + member.name
            # Index the browser constructor and the inherited preview under metalbrew.RUA.
            if package == "metalbrew_sdk" and name == "RUA.__init__":
                continue
            if name == "RobotViews.preview_pose":
                name = "RUA.preview_pose"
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


for python, package in (
    (sdk, "metalbrew_sdk"),
    (root / "src/python", "metalbrew_playground"),
    (root / "src/python", "metalbrew_harness"),
):
    for path in sorted((python / package).rglob("*.py")):
        if package == "metalbrew_harness" and path.stem not in ("views", "workspace"):
            continue
        index(ast.parse(path.read_text()))
(sdk / "index.jsonl").write_text(
    "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in symbols)
)

world = ET.parse(root / "src/scenes/shared/models/tags/world.xml").find("worldbody")
table = ET.Element("body", name="worktable")
for geom in world.findall("geom"):
    if geom.get("name", "").startswith("objects/table"):
        geom.set("rgba", ".72 .49 .3 1")
        table.append(geom)
ET.ElementTree(table).write(target / "worktable.xml")
