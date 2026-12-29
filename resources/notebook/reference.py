import ast
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

root = Path(__file__).resolve().parents[2]
sdk = root / "src/sdk"
with TemporaryDirectory(dir=sdk.parent) as directory:
    subprocess.run(
        [
            sys.executable,
            "-m",
            "pip",
            "install",
            "--index-url",
            "https://pypi.org/simple",
            "--target",
            directory,
            "--python-version",
            "3.14",
            "--only-binary=:all:",
            "--no-compile",
            "--force-reinstall",
            "--no-cache-dir",
            "--no-deps",
            "metalbrew==0.0.1.dev0",
        ],
        check=True,
        env={**os.environ, "PIP_CONFIG_FILE": os.devnull},
    )
    source = Path(directory)
    package = source / "metalbrew_sdk"
    bundle = source / "sdk"
    modules = bundle / "metalbrew_sdk"
    modules.mkdir(parents=True)
    (source / "metalbrew.py").rename(bundle / "metalbrew.py")
    for name in ("web", "rua", "camera", "geometry.py", "robot.py", "trajectory.py"):
        (package / name).rename(modules / name)
    if sdk.exists():
        shutil.rmtree(sdk)
    bundle.rename(sdk)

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


for python, package in (
    (sdk, "metalbrew_sdk"),
    (root / "src/python", "metalbrew_playground"),
):
    for path in sorted((python / package).rglob("*.py")):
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
