import json
from pathlib import Path
from shlex import split

from metalbrew_notebook import loadImports, packageStatus
from pyodide.code import find_imports


def versions():
    from importlib.metadata import distributions

    return json.dumps(
        {d.name.lower().replace("_", "-"): d.version for d in distributions() if d.name}
    )


async def load_imports(source):
    try:
        names = find_imports(source)
    except SyntaxError:
        return
    imports = [
        f"import {name}"
        for name in names
        if not Path(f"/workspace/{name}.py").exists()
        and not Path(f"/workspace/{name}/__init__.py").exists()
    ]
    if imports:
        await loadImports("\n".join(imports))


async def install(requirements):
    await loadImports("import micropip")
    import micropip

    packageStatus(" ".join(requirements))
    try:
        await micropip.install(requirements)
    finally:
        packageStatus("")


async def prepare(source):
    lines = source.splitlines(keepends=True)
    while lines and lines[0].strip().startswith("%pip install "):
        args = split(lines.pop(0))[2:]
        if args == ["-r", "requirements.txt"]:
            args = [
                line.split("#", 1)[0].strip()
                for line in Path("/workspace/requirements.txt").read_text().splitlines()
                if line.split("#", 1)[0].strip()
            ]
        await install(args)
    return "".join(lines)
