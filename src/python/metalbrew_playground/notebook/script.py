import ast
import sys
from types import ModuleType

from metalbrew_packages import load_imports, prepare
from pyodide.code import eval_code_async

module = ModuleType("__main__")
count = 1


def reset(real=False):
    global count
    count = 1
    module.__dict__.clear()
    module.__dict__.update(__name__="__main__", __SIM__=not real, __REAL__=real)
    sys.modules["__main__"] = module


def execution_count():
    return count


def needs_notebook(source):
    rich = {"IPython", "ipywidgets", "matplotlib", "pyodide_kernel"}
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return any(
            line.lstrip().startswith(("%", "!", "?")) for line in source.splitlines()
        )
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.ImportFrom)
            and (node.module or "").split(".")[0] in rich
        ):
            return True
        if isinstance(node, ast.Import) and any(
            alias.name.split(".")[0] in rich for alias in node.names
        ):
            return True
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in ("display", "get_ipython")
        ):
            return True
    return False


def sdk_hint(source, error):
    if error.startswith("No module named 'metalbrew_sdk."):
        missing = error.split("'")[1]
        if missing == "metalbrew_sdk.eef" and "WujiHand" in source:
            return "robot.right.hand, robot.left.hand"
        names = {
            "metalbrew_sdk.camera.camera": "Cameras",
            "metalbrew_sdk.client": "available_devices",
            "metalbrew_sdk.lift": "LiftControl",
            "metalbrew_sdk.eef": "available_hands, DMGripper",
            "metalbrew_sdk.jaw": "jaw_angle, jaw_width",
        }
        if missing in names:
            return "from metalbrew import " + names[missing]
    if error.startswith("cannot import name 'Pose' from 'metalbrew_sdk.robot'"):
        return "from metalbrew import Pose"
    if (
        "metalbrew_playground" in error
        and "from metalbrew_playground import scene" in source
    ):
        return "from metalbrew import scene"
    if error == "available_joints" and ".available_joints(" in source:
        return "robot.joints"
    if error == "'Arm' object has no attribute 'elbow'" and (
        ".right.elbow" in source or ".left.elbow" in source
    ):
        return "robot.right_elbow, robot.left_elbow"
    if error == "Select available Wuji Hand 2 sides" and "hands" in source:
        return 'robot.eef.init("wuji_hand2", hands=[side])'
    if error == "Arm.follow() got an unexpected keyword argument 'ramp'":
        return "arm.follow(state, path, timing)  # C03_slot_pick, PassageTiming"


async def execute(source, cell, request):
    global count
    count += 1
    code = await prepare(source)
    await load_imports(code)
    try:
        result = await eval_code_async(code, globals=module.__dict__)
        if result is not None:
            module._ = result
            print(repr(result))
        return True
    except (ImportError, AttributeError, TypeError, ValueError) as error:
        if hint := sdk_hint(source, str(error)):
            error.add_note("MetalBrew SDK → " + hint)
        raise
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
