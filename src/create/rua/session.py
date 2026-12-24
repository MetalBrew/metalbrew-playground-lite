"""Stateful CodeAct session. The simulator, project and SDK bridge live elsewhere."""

import ast
import base64
import builtins
import functools
import inspect
import io
import json
import math
import symtable
import traceback

import numpy as np
from metalbrew_sdk.browser import ensure_package
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.rua import RUA
from pyodide.ffi import run_sync
from rua_session import activity, invoke, publish

moved = False


def call(op, *, channel=None, **args):
    global moved
    if "solver" in args and args["solver"] != active_solver:
        raise ValueError("Use the solver selected in RUA")
    payload = json.dumps(
        dict(op=op, **args), allow_nan=False, default=lambda x: x.tolist()
    )
    motion = op in (
        "goto",
        "arc",
        "hands",
        "gripper",
        "pick_place",
        "write",
    ) and not args.get("dry_run")
    if motion:
        moved = True
    result = run_sync(invoke(payload, channel)).to_py()
    if "error" in result:
        raise RuntimeError(result["error"])
    if "views" in result:
        return result["views"]
    if "frame" not in result:
        value = json.loads(result["json"])
        if motion and isinstance(value, dict):
            if op == "hands":
                for side, angles in value.items():
                    print(
                        side, "angles", None if angles is None else np.round(angles, 3)
                    )
            else:
                print(
                    op,
                    "both" if args.get("other") is not None else args["side"],
                    feedback(value),
                )
        return value
    meta = json.loads(result["frame"])
    shape = meta.pop("shape")
    for key in ("position", "rotation"):
        if meta[key] is not None:
            meta[key] = np.array(meta[key])
    rgb = np.asarray(result["rgb"], np.uint8).reshape(shape)
    depth = (
        np.asarray(result["depth"], np.float32).reshape(shape[:2])
        if "depth" in result
        else None
    )
    return CameraFrame(rgb, depth, **meta)


def as_image(image):
    ensure_package("PIL")
    from PIL import Image

    if isinstance(image, CameraFrame):
        image = image.rgb
    if not isinstance(image, Image.Image):
        image = Image.fromarray(np.asarray(image, np.uint8))
    return image


def photo(image):
    if image is None:
        return None
    picture = as_image(image).convert("RGB")
    picture.thumbnail((1280, 1280))
    output = io.BytesIO()
    picture.save(output, format="JPEG", quality=90)
    return "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode()


def preview(image, shared=False):
    output = io.BytesIO()
    picture = as_image(image)
    if not shared and picture.mode == "RGB":
        picture.save(output, format="JPEG", quality=90)
    else:
        picture.save(output, format="PNG", compress_level=1)
    publish(output.getvalue(), shared, picture.width, picture.height)


def display(image):
    preview(image, shared=True)


def compact(value):
    if isinstance(value, CameraFrame):
        return value.camera
    if isinstance(value, np.ndarray):
        if value.size > 4:
            return None
        value = value.tolist()
    if isinstance(value, np.generic):
        value = value.item()
    if isinstance(value, str):
        return value[:96]
    if isinstance(value, int) or isinstance(value, float) and math.isfinite(value):
        return value
    if (
        isinstance(value, (tuple, list))
        and len(value) <= 4
        and all(isinstance(x, (int, float, np.number)) for x in value)
    ):
        return [compact(x) for x in value]
    return None


def arguments(signature, args, kwargs):
    bound = signature.bind(*args, **kwargs).arguments
    params = {}
    for key, value in bound.items():
        if key == "self":
            continue
        elif key == "frames" and isinstance(value, (tuple, list)):
            params["count"] = len(value)
        elif key in ("left", "right") and isinstance(value, (list, tuple, np.ndarray)):
            params[key] = compact(value[:3])
        elif key in ("hand", "left", "right") and isinstance(value, dict):
            params[key] = ", ".join(value)
        elif key == "joints" and isinstance(value, dict):
            params["count"] = len(value)
        elif key == "model" and isinstance(value, dict):
            params[key] = compact(value.get("id"))
        elif key == "settings":
            params.update(
                {
                    k: compact(v)
                    for k, v in value.items()
                    if k in ("resolution", "depth", "ev")
                }
            )
        elif (small := compact(value)) is not None:
            params[key] = small
    return params


def feedback(value):
    if isinstance(value, CameraFrame):
        return {"camera": value.camera, "resolution": value.rgb.shape[1::-1]}
    if isinstance(value, dict):
        result = {}
        keys = "ok solver at width_m effort position center extent error_m err_deg warning error"
        for key in keys.split():
            if (item := compact(value.get(key))) is not None:
                result[key] = item
        if "tcps" in value:
            result["tcps"] = value["tcps"]
        if "stages" in value:
            result["stages"] = value["stages"]
        return result or None
    return compact(value)


def emit(**event):
    activity(json.dumps(event, allow_nan=False))


active = False


def traced(function):
    signature = inspect.signature(function)

    @functools.wraps(function)
    def run(*args, **kwargs):
        global active
        if active:
            return function(*args, **kwargs)
        active = True
        try:
            emit(method=function.__name__, args=arguments(signature, args, kwargs))
            value = function(*args, **kwargs)
            failed = isinstance(value, dict) and value.get("ok") is False
            emit(
                done=True,
                failed=failed,
                result=feedback(value),
                error=str(value.get("why") or "")[:300] if failed else "",
            )
            return value
        except Exception as exc:
            emit(done=True, failed=True, error=str(exc)[:300])
            raise
        finally:
            active = False

    return run


class Team:
    def peers(self):
        return call("peers", channel="team")

    def broadcast(self, text, image=None):
        return call("broadcast", channel="team", text=text, photo=photo(image))

    def send(self, peer, text, image=None):
        return call("send", channel="team", peer=peer, text=text, photo=photo(image))

    def wake(self, peer, text, image=None):
        return call("wake", channel="team", peer=peer, text=text, photo=photo(image))

    def sleep(self):
        return call("sleep", channel="team")

    def history(self, peer=None, *, after=0, before=None):
        return call("history", channel="team", peer=peer, after=after, before=before)

    def wait_for(self, after, *, peer=None, timeout=15):
        return call("wait_for", channel="team", peer=peer, after=after, timeout=timeout)


for cls in (RUA, Team):
    for method, function in inspect.getmembers(cls, inspect.isfunction):
        if not method.startswith("_") and method not in ("frame", "resolve_model"):
            setattr(cls, method, traced(function))
display = traced(display)


def load(name, globals=None, locals=None, fromlist=(), level=0):
    if name.startswith("numpy.") and not level:
        return __import__(name, fromlist=fromlist)
    if level or name not in (
        "numpy",
        "math",
        "cv2",
        "itertools",
        "statistics",
        "random",
        "collections",
    ):
        raise ImportError("Only local numerical and vision modules are available")
    if name == "cv2":
        ensure_package(name)
    return __import__(name, fromlist=fromlist)


names = """abs all any bool bytes dict divmod enumerate filter float frozenset int isinstance
len list map max min next iter print range repr reversed round set slice sorted str sum tuple zip
Exception ArithmeticError IndexError KeyError RuntimeError ValueError TypeError TimeoutError"""
allowed = {name: getattr(builtins, name) for name in names.split()}
allowed["__import__"] = load
allowed["type"] = lambda value: type(value)
scope = {
    "__builtins__": allowed,
    "robot": RUA(call=call, display=preview),
    "np": np,
    "math": math,
    "display": display,
    "team": Team(),
}
reserved = frozenset(scope) | {"s", "views", "f", "observe", "start", "before", "hands"}


snapshot = {"s": None, "views": {}, "hands": {}}
prefix = ""
last_value = None


def observe():
    global moved, snapshot
    moved = False
    robot = scope["robot"]
    before = snapshot
    previous = before["s"]
    scope.update(s=None, views={}, f=None, hands={}, before=before)
    state = scope["s"] = robot.state()
    snapshot = {key: scope[key] for key in ("s", "views", "hands")}
    scope.setdefault("start", snapshot)
    print(state.capabilities, state.arms, state.cameras)
    if state.cameras:
        try:
            views = robot.look("all", tile=True, raw=state.backend == "real")
        except (RuntimeError, ValueError, OSError) as exc:
            print("Views unavailable:", exc)
        else:
            scope["views"].update(views)
            scope["f"] = next(iter(views.values()))
            for key, frame in views.items():
                prior = before["views"].get(key)
                repeated = prior is not None and (
                    frame.sequence is not None
                    and prior.sequence == frame.sequence
                    or frame.time is not None
                    and prior.time == frame.time
                )
                print(
                    key,
                    "same sequence/time" if repeated else "",
                    frame.rgb.shape[:2],
                    frame.sync,
                    "sequence",
                    frame.sequence,
                    "time",
                    frame.time,
                )
    for side, arm in state.arms.items():
        if previous:
            old = previous.arms[side]
            if "tcp" in arm and "tcp" in old:
                print(
                    side,
                    "delta_xyz_m",
                    np.round(np.subtract(arm["tcp"][:3], old["tcp"][:3]), 5),
                )
            if arm.get("width_m") is not None and old.get("width_m") is not None:
                print(side, "delta_width_m", round(arm["width_m"] - old["width_m"], 5))
        if arm["tool"] == "wuji_hand2":
            try:
                hand = robot.hand(side)
            except (RuntimeError, ValueError) as exc:
                print(side, "hand unavailable:", exc)
                continue
            if hand.angles is None:
                print(side, "hand unavailable:", hand.error)
                continue
            scope["hands"][side] = hand
            print(
                side,
                "angles",
                np.round(hand.angles, 3),
                "effort",
                None if hand.effort is None else np.round(hand.effort, 3),
            )
            if hand.tips is not None:
                print(side, "tips", np.round(hand.tips, 4))
                pinch = np.linalg.norm(hand.tips[1:] - hand.tips[0], axis=1)
                print(side, "thumb_gaps_m", np.round(pinch, 4))
                prior = before["hands"].get(side)
                if prior is not None and prior.tips is not None:
                    print(side, "delta_tips_m", np.round(hand.tips - prior.tips, 4))


scope["observe"] = observe


saved_names = set()


def skill_globals(table):
    for symbol in table.get_symbols():
        if symbol.is_referenced() and symbol.is_global():
            yield symbol.get_name()
    for child in table.get_children():
        yield from skill_globals(child)


def execute(code, partial=False, solver="ik"):
    global prefix, last_value, active_solver
    active_solver = scope["robot"].solver = solver
    try:
        if prefix is None:
            return None
        if not code.startswith(prefix):
            raise ValueError("Python arguments changed during streaming")
        try:
            tree = ast.parse(code[len(prefix) :], "<robot>")
        except SyntaxError:
            if partial:
                return
            raise
        if partial and not all(
            isinstance(node, (ast.Assign, ast.Expr, ast.Import, ast.ImportFrom))
            for node in tree.body
        ):
            return
        for node in ast.walk(tree):
            if partial and isinstance(node, ast.Name) and node.id == "team":
                return
            if isinstance(node, ast.Attribute) and (
                node.attr.startswith("_")
                or node.attr
                in {
                    "request",
                    "gi_frame",
                    "cr_frame",
                    "ag_frame",
                    "tb_frame",
                    "f_globals",
                    "f_locals",
                    "f_builtins",
                    "format",
                    "format_map",
                    "tofile",
                    "fromfile",
                    "load",
                    "save",
                    "dump",
                    "memmap",
                    "ctypeslib",
                    "ctypes",
                    "imread",
                    "imwrite",
                    "VideoCapture",
                }
            ):
                raise ValueError("Unavailable in RUA chat: " + node.attr)
            if isinstance(node, (ast.Name, ast.alias)) and (
                node.id if isinstance(node, ast.Name) else node.name
            ).startswith("__"):
                raise ValueError("Private names unavailable")
        skills = {}
        for node in tree.body:
            if not isinstance(node, ast.FunctionDef) or not any(
                isinstance(d, ast.Name) and d.id == "skill" for d in node.decorator_list
            ):
                continue
            if node.name in reserved or len(node.decorator_list) != 1:
                raise ValueError("Use @skill alone on a new function name")
            if (
                node.returns
                or node.type_params
                or any(
                    isinstance(a, ast.arg) and a.annotation for a in ast.walk(node.args)
                )
            ):
                raise ValueError("Use a plain function without annotations for @skill")
            for default in (*node.args.defaults, *node.args.kw_defaults):
                if default is not None:
                    ast.literal_eval(default)
            node.decorator_list.clear()
            skills[node.name] = {
                "source": ast.unparse(node),
                "signature": f"{node.name}({ast.unparse(node.args)})",
                "purpose": (ast.get_docstring(node) or "").split("\n", 1)[0][:120],
            }
        for name, skill in skills.items():
            table = symtable.symtable(skill["source"], "<skill>", "exec")
            missing = (
                set(skill_globals(table))
                - reserved
                - allowed.keys()
                - saved_names
                - skills.keys()
            )
            if missing:
                raise ValueError(
                    f"{name} needs turn-local names: {', '.join(sorted(missing))}"
                )
        if tree.body:
            last = (
                tree.body.pop().value if isinstance(tree.body[-1], ast.Expr) else None
            )
            if tree.body:
                exec(compile(tree, "<robot>", "exec"), scope)
            last_value = (
                eval(compile(ast.Expression(last), "<robot>", "eval"), scope)
                if last
                else None
            )
        if partial:
            prefix = code
            return
        if isinstance(last_value, CameraFrame):
            print(
                last_value.camera,
                last_value.frame_id,
                last_value.rgb.shape,
                "t =",
                last_value.time,
            )
        elif last_value is not None:
            print(repr(last_value))
        saved_names.update(skills)
        return json.dumps(skills) if skills else ""
    except Exception as exc:
        prefix = None
        if moved:
            print("Motion may be partially complete. Check the updated observation.")
        print("".join(traceback.format_exception(exc, limit=-4)))
        return None
    finally:
        if not partial:
            prefix, last_value = "", None
            if moved:
                try:
                    observe()
                except (RuntimeError, ValueError, TimeoutError) as exc:
                    print("Observation incomplete:", exc)
