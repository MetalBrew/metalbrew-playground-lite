"""Stateful CodeAct session. The simulator, project and SDK bridge live elsewhere."""

import ast
import base64
import builtins
import functools
import inspect
import io
import json
import math
import traceback

import numpy as np
from _rua import activity, invoke, publish, team
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.rua import RUA
from PIL import Image
from pyodide.ffi import run_sync


def call(op, *, channel=None, **args):
    payload = json.dumps(
        dict(op=op, **args), allow_nan=False, default=lambda x: x.tolist()
    )
    result = run_sync(invoke(payload, channel)).to_py()
    if "error" in result:
        raise RuntimeError(result["error"])
    if "frame" not in result:
        return json.loads(result["json"])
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
    as_image(image).save(output, format="PNG")
    publish(output.getvalue(), shared)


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
    if isinstance(value, (int, float)) and math.isfinite(value):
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
            if isinstance(value, CameraFrame):
                params["cam"] = value.camera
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
        keys = "ok reachable blocked solver at width holding position center extent error_m"
        for key in keys.split():
            if (item := compact(value.get(key))) is not None:
                result[key] = item
        return result or None
    return compact(value)


def emit(**event):
    try:
        activity(json.dumps(event, allow_nan=False))
    except (TypeError, ValueError, OverflowError):
        activity('{"method":"python"}' if "method" in event else '{"done":true}')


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
            try:
                params = arguments(signature, args, kwargs)
            except (TypeError, ValueError, OverflowError):
                emit(method="python")
            else:
                emit(method=function.__name__, args=params)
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


for cls in (RUA, CameraFrame, Team):
    for method, function in inspect.getmembers(cls, inspect.isfunction):
        if not method.startswith("_"):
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
        from metalbrew_sdk._browser import ensure_package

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
}
if team:
    scope["team"] = Team()


def execute(code):
    try:
        tree = ast.parse(code, "<robot>")
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and (
                node.attr.startswith("_")
                or node.attr
                in {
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
        last = (
            tree.body.pop().value
            if tree.body and isinstance(tree.body[-1], ast.Expr)
            else None
        )
        exec(compile(tree, "<robot>", "exec"), scope)
        if last is not None:
            value = eval(compile(ast.Expression(last), "<robot>", "eval"), scope)
            if isinstance(value, CameraFrame):
                print(value.camera, value.frame_id, value.rgb.shape, "t =", value.time)
            elif value is not None:
                print(repr(value))
        return True
    except Exception as exc:
        print("".join(traceback.format_exception(exc, limit=-4)))
        return False
