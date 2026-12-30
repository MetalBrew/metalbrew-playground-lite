import ast
import json
import os
import shutil
import subprocess
import sys
from hashlib import sha256
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit
from urllib.request import urlopen
from xml.etree import ElementTree as ET

root = Path(__file__).resolve().parents[2]
sdk = root / "src/sdk"
with TemporaryDirectory(dir=sdk.parent) as directory:
    source = Path(directory)
    env = {**os.environ, "PIP_CONFIG_FILE": os.devnull}
    if find_spec("pip") is None:
        # EdgeOne's build image provides Python without pip.
        wheel = source / "pip-25.3-py3-none-any.whl"
        url = (
            "https://files.pythonhosted.org/packages/44/3c/"
            "d717024885424591d5376220b5e836c2d5293ce2011523c9de23ff7bf068/"
            + wheel.name
        )
        with urlopen(url, timeout=60) as response:
            data = response.read()
        if sha256(data).hexdigest() != "9655943313a94722b7774661c21049070f6bbb0a1516bf02f7c8d5d9201514cd":
            raise RuntimeError("pip wheel checksum mismatch")
        wheel.write_bytes(data)
        paths = [str(wheel)]
        if env.get("PYTHONPATH"):
            paths.append(env["PYTHONPATH"])
        env["PYTHONPATH"] = os.pathsep.join(paths)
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
            "--report",
            str(source / "install.json"),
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
        env=env,
    )
    package = source / "metalbrew_sdk"
    bundle = source / "sdk"
    modules = bundle / "metalbrew_sdk"
    modules.mkdir(parents=True)
    (installed,) = json.loads((source / "install.json").read_text())["install"]
    download = installed["download_info"]
    filename = Path(unquote(urlsplit(download["url"]).path)).name
    parts = filename.split("-")
    build = {
        "version": installed["metadata"]["version"],
        "build": parts[2] if len(parts) == 6 else None,
        "wheel": filename,
        "sha256": download["archive_info"]["hashes"]["sha256"],
    }
    # Carry the exact browser SDK delta until the OS wheel includes both methods.
    robot = package / "web/robot.py"
    if "def gravity_compensation(" not in robot.read_text():
        patch = Path(__file__).with_name("sdk-arm-control.patch").resolve()
        subprocess.run(
            ["git", "apply", "--no-index", f"--directory={source.relative_to(root).as_posix()}", str(patch)],
            cwd=root,
            check=True,
        )
        build["patch"] = sha256(patch.read_bytes()).hexdigest()
    api = robot.read_text()
    for method in ("gravity_compensation", "hold_position", "compensated_arm"):
        if f"def {method}(" not in api:
            raise RuntimeError(f"Missing SDK method {method}")
    (bundle / "build.json").write_text(json.dumps(build) + "\n")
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
