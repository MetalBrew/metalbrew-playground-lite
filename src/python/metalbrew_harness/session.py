"""Streaming cell execution and per-turn globals."""

import ast
import builtins
import contextlib
import io
import json
import math
import symtable
import traceback
from types import SimpleNamespace

import numpy as np
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.rua import Result
from metalbrew_sdk.web.bridge import ensure_package

from . import activity, bridge
from .bridge import Rejected, call, preview, scope
from .observation import observe
from .robot import SessionRobot, Team, display
from .scheduler import control

streams = {
    "io": SimpleNamespace(StringIO=io.StringIO, BytesIO=io.BytesIO),
    "contextlib": SimpleNamespace(
        redirect_stdout=contextlib.redirect_stdout,
        redirect_stderr=contextlib.redirect_stderr,
    ),
}


def load(name, globals=None, locals=None, fromlist=(), level=0):
    if not level and name in streams:
        return streams[name]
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
        raise ImportError(f"Module {name!r} is unavailable in RUA")
    if name == "cv2":
        ensure_package(name)
    return __import__(name, fromlist=fromlist)


names = """abs all any bool bytes dict dir divmod enumerate filter float frozenset int isinstance
len list map max min next iter print range repr reversed round set slice sorted str sum tuple zip
Exception ArithmeticError IndexError KeyError RuntimeError ValueError TypeError TimeoutError"""


def session_print(*args, **kwargs):
    job = bridge.background.get()
    if job:
        kwargs.setdefault("file", job.output)
    print(*args, **kwargs)


allowed = {name: getattr(builtins, name) for name in names.split()}
allowed["print"] = session_print
allowed["__import__"] = load
allowed["type"] = lambda value: type(value)

saved_names = set()


def request_compaction():
    if not bridge.background.get():
        bridge.compact_cell = bridge.cell


scope.update(
    __builtins__=allowed,
    robot=None,
    np=np,
    math=math,
    display=display,
    team=Team(),
    observe=observe,
    control=control,
    compact=request_compaction,
)


reserved = frozenset(scope).union(
    ("s", "views", "f", "start", "before", "hands", "history")
)


def skill_globals(table):
    for symbol in table.get_symbols():
        if symbol.is_referenced() and symbol.is_global():
            yield symbol.get_name()
    for child in table.get_children():
        yield from skill_globals(child)


prefix = ""
last_value = None


def report_error(exc, filename, code):
    frames = [
        (frame.f_code, line)
        for frame, line in traceback.walk_tb(exc.__traceback__)
        if frame.f_code.co_filename.startswith("<robot:")
    ]
    lines = code.splitlines()
    for function, line in frames[-4:]:
        source = function.co_filename
        where = (
            "this cell"
            if source == filename
            else source.strip("<>").replace("robot:", "cell ")
        )
        name = "" if function.co_name == "<module>" else f" in {function.co_name}"
        location = f"{where}, line {line}{name}"
        if source == filename and 1 <= line <= len(lines):
            location += "  " + lines[line - 1].strip()[:180]
        print(location)
    if isinstance(exc, Rejected):
        print(exc)
    else:
        print("".join(traceback.format_exception_only(exc)).rstrip())
        if str(exc) == "Camera calibration unavailable":
            print(
                "For raw onboard RGB try frame.calibrated() before rotating or cropping."
            )


def execute(
    code, partial=False, ik="off", auto_observe=True, team=True, recording=False
):
    global prefix, last_value
    filename = f"<robot:{bridge.cell}>"
    bridge.ik_mode = ik
    if scope["robot"] is None:
        if recording:
            from .review import RecordingRobot as cls
        else:
            cls = SessionRobot
        scope["robot"] = cls(call=call, display=preview)
    if not team:
        scope.pop("team", None)
    try:
        if prefix is None:
            return None
        if not code.startswith(prefix):
            raise ValueError("Python arguments changed during streaming")
        try:
            tree = ast.parse("\n" * prefix.count("\n") + code[len(prefix) :], filename)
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
                isinstance(node.ctx, ast.Load) and node.attr == "__doc__"
            ):
                continue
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
                hint = (
                    " RUA Result supports .keys() and .get(), e.g. robot.measure_pose().keys()."
                    if node.attr == "__dict__"
                    else ""
                )
                raise ValueError(
                    f"Line {node.lineno}: unavailable in RUA chat: {node.attr}.{hint}"
                )
            if isinstance(node, (ast.Name, ast.alias)) and (
                node.id if isinstance(node, ast.Name) else node.name
            ).startswith("__"):
                raise ValueError(f"Line {node.lineno}: private names unavailable")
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
                exec(compile(tree, filename, "exec"), scope)
            last_value = (
                eval(compile(ast.Expression(last), filename, "eval"), scope)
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
        elif last_value is not None and not (
            isinstance(last_value, Result) and "images" in last_value
        ):
            print(repr(last_value))
        saved_names.update(skills)
        if skills or bridge.compact_cell == bridge.cell:
            return json.dumps(
                {
                    "skills": skills or None,
                    "compact": bridge.compact_cell == bridge.cell,
                }
            )
        return ""
    except Exception as exc:
        prefix = None
        report_error(exc, filename, code)
        return None
    finally:
        if not partial:
            if activity.long_preview:
                op, duration, timing = activity.long_preview
                activity.long_preview = None
                detail = ""
                if timing:
                    detail = f" Joint-speed limited on {timing['joint_limited']}/{timing['segments']} segments."
                print(
                    f"Longest preview was {op} at {duration:.2f}s.{detail} "
                    "Use robot.launch(..., stop_if=predicate) for feedback-based interruption and robot.join() to collect."
                )
            bridge.cell += 1
            prefix, last_value = "", None
            if bridge.moved and auto_observe:
                bridge.automatic = True
                try:
                    observe()
                except (RuntimeError, ValueError, TimeoutError) as exc:
                    print("Observation incomplete:", exc)
                finally:
                    bridge.automatic = False
