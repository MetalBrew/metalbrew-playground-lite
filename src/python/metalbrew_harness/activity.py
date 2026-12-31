"""Compact arguments and receipts for Lite's execution panel."""

import functools
import inspect
import json
import math

import numpy as np
from metalbrew_sdk.camera.frame import CameraFrame
from rua_session import activity, reserve

from .bridge import ACTIONS, background

long_preview = None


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


def arguments(bound):
    params = {}
    for key, value in bound.items():
        if key == "self":
            continue
        elif key in ("yaw", "pitch") and np.ndim(value) == 1:
            params[key] = list(map(float, value))
        elif key == "cam" and isinstance(value, (list, tuple)):
            params[key] = [compact(cam) for cam in value[:12]]
        elif key == "frames" and isinstance(value, (tuple, list)):
            params["count"] = len(value)
        elif (
            key in ("hand", "left", "right")
            and isinstance(value, (list, tuple, np.ndarray))
            and np.shape(value) == (5, 4)
        ):
            params[key] = "5×4"
        elif key in ("left", "right") and isinstance(value, (list, tuple, np.ndarray)):
            params[key] = compact(value[:3])
        elif key in (
            "hand",
            "left",
            "right",
            "hands",
            "tips",
            "fingers",
        ) and isinstance(value, dict):
            params[key] = ", ".join(value)
        elif key == "joints" and isinstance(value, dict):
            params["count"] = len(value)
            if value and value.keys() <= {"head_yaw_joint", "head_pitch_joint"}:
                params["head"] = {name: compact(angle) for name, angle in value.items()}
        elif key == "model" and isinstance(value, dict):
            params[key] = compact(value.get("id"))
        elif key == "settings":
            params.update(
                {
                    k: compact(v)
                    for k, v in value.items()
                    if k in ("resized", "depth", "raw")
                }
            )
        elif (small := compact(value)) is not None:
            params[key] = small
    return params


def feedback(value, method=None):
    if method == "review":
        result = {
            k: value[k]
            for k in (
                "origin",
                "anchor",
                "from",
                "to",
                "cameras",
                "sides",
                "truncated",
                "errors",
            )
        }
        result.update(
            action=value.get("action"),
            event=value.get("event"),
            frames=len(value.frames),
            samples=len(value.curve),
            shown=value.shown,
            coverage=value.coverage,
        )
        return result
    if method == "recording":
        return {
            k: value.get(k)
            for k in ("now", "from", "active", "cameras", "samples", "error")
        }
    if isinstance(value, CameraFrame):
        return {"camera": value.camera, "resolution": value.rgb.shape[1::-1]}
    if isinstance(value, dict):
        result = {}
        keys = "ok yaw pitch time anchor action event motion duration segment segments at width_m effort delta_width_m delta_effort position center extent error_m anchor_at anchor_error_m err_deg warning error"
        for key in keys.split():
            if (item := compact(value.get(key))) is not None:
                result[key] = item
        for key in ("tcps", "ik_error", "posture", "timing"):
            if key in value:
                result[key] = value[key]
        return result or None
    return compact(value)


def emit(**event):
    activity(json.dumps(event, allow_nan=False))


active = False


def traced(function):
    signature = inspect.signature(function)

    @functools.wraps(function)
    def run(*args, **kwargs):
        global active, long_preview
        if active or background.get():
            return function(*args, **kwargs)
        active = True
        params = None
        try:
            bound = signature.bind(*args, **kwargs).arguments
            if function.__name__ == "launch" and bound["action"] in ACTIONS:
                method = getattr(bound["self"], bound["action"])
                motion = inspect.signature(method).bind(
                    *bound.get("args", ()), **bound.get("kwargs", {})
                )
                params = {
                    "action": bound["action"],
                    "params": arguments(motion.arguments),
                }
            elif function.__name__ == "launch" and bound["action"] == "control":
                params = {
                    "action": "control",
                    "params": arguments(bound.get("kwargs", {})),
                }
            else:
                params = arguments(bound)
            emit(method=function.__name__, args=params)
            value = function(*args, **kwargs)
            if (
                params.get("dry_run")
                and value.get("duration", 0) >= 5
                and (long_preview is None or value["duration"] > long_preview[1])
            ):
                long_preview = function.__name__, value["duration"], value.get("timing")
            failed = isinstance(value, dict) and value.get("ok") is False
            emit(
                done=True,
                failed=failed,
                result=feedback(value, function.__name__),
                error=str(value.get("why") or "")[:300] if failed else "",
            )
            return value
        except Exception as exc:
            reserve([])
            if params is None:
                emit(method=function.__name__, args={})
            emit(done=True, failed=True, error=str(exc)[:300])
            raise
        finally:
            active = False

    return run
