"""Stateful CodeAct session. The simulator, project and SDK bridge live elsewhere."""

import ast
import base64
import builtins
import contextlib
import functools
import inspect
import io
import json
import math
import symtable
import traceback
from collections import deque
from types import SimpleNamespace

import numpy as np
from metalbrew_sdk.browser import ensure_package
from metalbrew_sdk.camera.camera import jpeg_rgb
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.rua import RUA, Result
from pyodide.ffi import run_sync
from rua_session import activity, invoke, publish, reserve

moved = False
launching = False
keyik_enabled = False
observing = False
automatic = False
MOTIONS = ("goto", "arc", "hands", "gripper", "write", "keyframes", "lift")


class Rejected(ValueError):
    def __init__(self, op, why):
        super().__init__(f"{op} rejected before motion: {why}")


def call(op, *, channel=None, **args):
    global moved
    if op in ("goto", "arc") and not keyik_enabled:
        raise ValueError(f"{op} requires KeyIK")
    if op == "state" and observing:
        args["observation"] = True
    payload = json.dumps(
        dict(op=op, **args), allow_nan=False, default=lambda x: x.tolist()
    )
    motion = op in MOTIONS and not args.get("dry_run")
    if launching and motion:
        channel = "launch"
        motion = False
    result = run_sync(invoke(payload, channel)).to_py()
    if "error" in result:
        if motion:
            if result.get("submitted") is False:
                raise Rejected(op, result["error"])
            moved = True
            raise RuntimeError(
                f"{op} outcome unknown. Inspect feedback. {result['error']}"
            )
        raise RuntimeError(result["error"])
    if "views" in result:
        return result["views"]
    if "frame" not in result:
        value = json.loads(result["json"])
        if "images" in result:
            value["images"] = [jpeg_rgb(bytes(im)) for im in result["images"]]
            for row, rgb in zip(value["frames"], value["images"], strict=True):
                row["height"], row["width"] = rgb.shape[:2]
        if motion:
            if isinstance(value, dict) and value.get("submitted") is False:
                raise Rejected(op, value["why"])
            moved = True
            if op in ("goto", "arc", "gripper"):
                side = "both" if args.get("other") is not None else args["side"]
                print(op, side, brief(feedback(value)))
        return value
    return camera_frame(result)


def camera_frame(result):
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
    output = io.BytesIO()
    picture.save(output, format="JPEG", quality=90)
    return "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode()


def model_size(resized):
    if resized is None or resized is False or (type(resized) is int and resized > 0):
        return resized
    raise ValueError(
        "resized expects a positive long edge in pixels or False for native size"
    )


def preview(
    image,
    shared=False,
    *,
    camera=None,
    crop=None,
    timestamp=None,
    review=None,
    resized=None,
    tiles=None,
):
    output = io.BytesIO()
    picture = as_image(image)
    reserve([picture.size], True)
    if not shared and picture.mode == "RGB":
        picture.save(output, format="JPEG", quality=85)
    else:
        picture.save(output, format="PNG", compress_level=1)
    original = output.getvalue()
    if isinstance(image, CameraFrame):
        camera, timestamp = image.camera, image.time
    metadata = dict(
        camera=camera,
        crop=crop,
        timestamp=timestamp,
        automatic=automatic,
        resized=model_size(resized),
        tiles=tiles,
        review=review,
    )
    publish(
        original,
        shared,
        picture.width,
        picture.height,
        json.dumps(metadata, default=lambda v: v.tolist()),
    )


def display(image, *, resized=None):
    preview(image, shared=True, resized=resized)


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
        elif key in ("yaw", "pitch") and np.ndim(value) == 1:
            params[key] = list(map(float, value))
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


def feedback(value):
    if isinstance(value, CameraFrame):
        return {"camera": value.camera, "resolution": value.rgb.shape[1::-1]}
    if isinstance(value, dict):
        result = {}
        keys = "ok yaw pitch time duration segment segments at width_m effort delta_width_m delta_effort position center extent error_m anchor_at anchor_error_m err_deg warning error"
        for key in keys.split():
            if (item := compact(value.get(key))) is not None:
                result[key] = item
        for key in ("tcps", "ik_error", "posture"):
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
            reserve([])
            emit(done=True, failed=True, error=str(exc)[:300])
            raise
        finally:
            active = False

    return run


def review_sheet(clip, width):
    ensure_package("PIL")
    from PIL import Image, ImageDraw

    frames, curve = clip["frames"], clip["curve"]
    height = round(width * 9 / 16)
    cols = min(4, max(2, math.ceil(math.sqrt(len(frames)))))
    bottom = math.ceil(len(frames) / cols) * (height + 21)
    size = max(420, cols * width)
    sheet = Image.new("RGB", (size, bottom + 194), "#142333")
    draw = ImageDraw.Draw(sheet)
    for i, (frame, rgb) in enumerate(zip(frames, clip["images"], strict=True)):
        x, y = i % cols * width, i // cols * (height + 21)
        image = Image.fromarray(rgb)
        image.thumbnail((width, height))
        sheet.paste(image, (x, y))
        draw.text(
            (x + 3, y + height + 2), f"#{i + 1}  {frame['t']:+.3f}s", fill="#e1f8ff"
        )
    title = f"{clip['cam']} camera  /  {clip['side']} jaw  /  {clip['origin']}"
    if clip["truncated"]:
        title += "  [clipped]"
    draw.text((8, bottom + 4), title, fill="white")
    rows = frames + curve
    lo, hi = min(r["t"] for r in rows), max(r["t"] for r in rows)

    def time_x(t):
        return 112 + (size - 127) * (t - lo) / max(hi - lo, 0.001)

    curve = [
        dict(row, z_m=row["tcp_m"][2] if row.get("tcp_m") else None) for row in curve
    ]
    for i, (key, label, scale, color) in enumerate(
        [
            ("width_m", "gap mm", 1000, "#60e5d3"),
            ("effort", "effort", 1, "#ffc368"),
            ("z_m", "TCP z mm", 1000, "#93bcff"),
        ]
    ):
        y = bottom + 28 + 48 * i
        values = [r[key] * scale for r in curve if r[key] is not None]
        draw.text((8, y), label, fill=color)
        if not values:
            draw.text((112, y), "No samples", fill=color)
            continue
        low, high = min(values), max(values)
        draw.text((8, y + 15), f"{low:.2f}..{high:.2f}", fill=color)
        for row in frames:
            x = time_x(row["t"])
            draw.line((x, y, x, y + 35), fill="#40566c")
        last = None
        for row in curve:
            value = row[key]
            if value is None:
                last = None
                continue
            x = time_x(row["t"])
            point = (x, y + 35 - 35 * (value * scale - low) / max(0.01, high - low))
            if last and row["t"] - last[0] <= 0.15:
                draw.line((last[1], point), fill=color, width=2)
            else:
                draw.point(point, fill=color)
            last = row["t"], point
    draw.text((112, bottom + 173), f"{lo:+.3f}s", fill="white")
    draw.text((size - 12, bottom + 173), f"{hi:+.3f}s", anchor="ra", fill="white")
    return sheet


class Review(Result):
    def __repr__(self):
        return f"Review({len(self.frames)} frames, {len(self.curve)} samples)"


class SessionRobot(RUA):
    def mark(self, image, label):
        return call("mark", channel="context", id=image, label=label)

    def marks(self):
        return call("marks", channel="context")

    def recall(self, id, *, section=None, offset=0, resized=None):
        return call(
            "recall",
            channel="context",
            id=id,
            section=section,
            offset=offset,
            resized=model_size(resized),
        )

    def source_pixel(self, id, xy):
        """Map a pixel in the latest visible rendering to the source view."""
        return call("source_pixel", channel="context", id=id, xy=xy)

    def environment(self):
        return call("environment", channel="context")

    def _tile(self, frames):
        previous = self.display
        times = [
            round(frame.time, 4) if frame.time is not None else None
            for frame in frames.values()
        ]
        self.display = functools.partial(
            previous,
            camera=",".join(frames),
            tiles=[frame.rgb.shape[1::-1] for frame in frames.values()],
            timestamp=times if any(t is not None for t in times) else None,
        )
        try:
            return super()._tile(frames)
        finally:
            self.display = previous

    def _tile_layout(self, sizes):
        widths, height = super()._tile_layout(sizes)
        reserve([(sum(widths), height)])
        return widths, height

    def _plan_views(self, cam, *, crop=None, tile=False, **_):
        keys = self.cameras if cam == "all" else [cam]
        if not keys:
            return
        sizes = []
        for key in keys:
            size = self.cameras.get(key, {}).get("resolution")
            if (
                not isinstance(size, (tuple, list))
                or len(size) != 2
                or not all(isinstance(v, (int, np.integer)) and v > 0 for v in size)
            ):
                return
            if crop is not None:
                x, y, w, h = crop
                if (
                    min(x, y) < 0
                    or min(w, h) <= 0
                    or x + w > size[0]
                    or y + h > size[1]
                ):
                    return
                size = w, h
            sizes.append(tuple(map(int, size)))
        if tile and cam == "all":
            self._tile_layout(sizes)
        else:
            reserve(sizes)

    @functools.wraps(RUA.look)
    def look(self, cam="head", **settings):
        previous = self.display
        if "resized" in settings:
            self.display = functools.partial(
                previous, resized=model_size(settings.pop("resized"))
            )
        camera = cam.camera if isinstance(cam, CameraFrame) else cam
        self.display = functools.partial(
            self.display,
            camera=camera,
            crop=settings.get("crop"),
            timestamp=cam.time if isinstance(cam, CameraFrame) else None,
        )
        try:
            return self._look(cam, **settings)
        finally:
            self.display = previous

    def _look(self, cam, **settings):
        if isinstance(cam, str):
            if cam != "all":
                self._plan_views(cam, **settings)
                try:
                    drawing = {
                        key: settings.pop(key)
                        for key in ("grid", "marks", "tile")
                        if key in settings
                    }
                    frame = self.camera(cam, **settings)
                    self.display = functools.partial(self.display, timestamp=frame.time)
                    return super().look(frame, **drawing)
                finally:
                    reserve([])
            live = settings.pop("live", False)
            if live and settings.keys() - {"grid", "marks", "crop", "tile"}:
                raise ValueError("Live views are raw RGB only")
            capture = invoke(json.dumps({"op": "views", "live": live}), "views")
            frames = {}
            try:
                if not live:
                    if not hasattr(self, "backend"):
                        self.state()
                    if self.cameras:
                        self._plan_views(cam, **settings)
                        frames = super().look(cam, **settings)
            except (RuntimeError, ValueError, OSError) as exc:
                print("Onboard views unavailable:", exc)
            finally:
                reserve([])
                result = run_sync(capture).to_py()
            if "error" in result:
                raise RuntimeError(result["error"])
            options = {
                k: settings[k] for k in ("grid", "marks", "crop") if k in settings
            }
            extra = {}
            for key, packet in result["views"].items():
                if "error" in packet:
                    print(key, "unavailable:", packet["error"])
                    continue
                extra[key] = camera_frame(packet)
            if settings.get("tile") and extra:
                ensure_package("PIL")
                self._tile({k: f.crop(settings.get("crop")) for k, f in extra.items()})
            else:
                for frame in extra.values():
                    self.look(frame, **options)
            return frames | extra
        if isinstance(cam, CameraFrame):
            crop = settings.get("crop")
            size = cam.rgb.shape[1::-1] if crop is None else crop[2:]
            if len(size) == 2 and min(size) > 0:
                reserve([tuple(map(int, size))], True)
        return super().look(cam, **settings)

    def camera(self, cam="head", *, crop=None, depth=True, raw=False):
        if cam.startswith("external/"):
            return self.external(cam.split("/", 1)[1], crop=crop)
        if cam.startswith("onboard/"):
            return call(
                "onboard",
                channel="environment",
                id=cam.split("/", 1)[1],
                crop=crop,
            )
        return super().camera(cam, crop=crop, depth=depth, raw=raw)

    def onboard(self, name):
        return call("onboard", channel="environment", id=name)

    def external_cameras(self):
        return call("list", channel="environment")

    def external(self, id, *, crop=None):
        return call("read", channel="environment", id=id, crop=crop)

    def record(self, cam, *, side=None):
        """Start one rolling camera and gripper recording for this task."""
        side = cam if side is None else side
        state = scope.get("s") or self.state()
        if (
            cam not in state.cameras
            or state.arms.get(side, {}).get("tool") != "gripper"
        ):
            raise ValueError("Select an available camera and mounted gripper side")
        return call("record", channel="recording", cam=cam, side=side)

    def stop_recording(self):
        return call("stop_recording", channel="recording")

    def recording(self):
        return call("recording", channel="recording")

    def review(
        self,
        start=-2.0,
        end=0.0,
        *,
        origin="latest",
        action=-1,
        interval=0.2,
        count=12,
        width=256,
        cam=None,
        side=None,
    ):
        """Show time-aligned RGB and grip feedback. Offsets are seconds."""
        if type(width) is not int or not 96 <= width <= 320:
            raise ValueError("Expected width 96–320 px")
        clip = call(
            "review",
            channel="recording",
            start=start,
            end=end,
            origin=origin,
            action=action,
            interval=interval,
            count=count,
            cam=cam,
            side=side,
        )
        preview(
            review_sheet(clip, width),
            camera=clip["cam"],
            resized=False,
            review=dict(origin=clip["origin"], action=clip.get("action")),
        )
        print(
            "review",
            len(clip["frames"]),
            "frames,",
            len(clip["curve"]),
            "jaw samples",
            "clipped" if clip["truncated"] else "",
            clip.get("error", ""),
        )
        return Review(clip)

    def watch_joints(self, names=None):
        names = list(dict.fromkeys(names or ()))
        if names and not set(names) <= (scope.get("s") or self.state()).limits.keys():
            raise ValueError("Use exact joint names from s.limits")
        return call(
            "watch", channel="monitor", kind="joints", names=names, enabled=bool(names)
        )

    def watch_grip(
        self, side, *, window_s=1.0, drop_m=0.002, closed_m=0.002, enabled=True
    ):
        if enabled and (scope.get("s") or self.state()).arms[side]["tool"] != "gripper":
            raise ValueError("Select a mounted gripper")
        return call(
            "watch",
            channel="monitor",
            kind="grip",
            side=side,
            window_s=window_s,
            drop_m=drop_m,
            closed_m=closed_m,
            enabled=enabled,
        )

    def watch_hand(
        self,
        side,
        *,
        fingers=("thumb", "index"),
        window_s=0.8,
        drop_m=0.003,
        error_rad=0.12,
        empty=False,
        enabled=True,
    ):
        if (
            enabled
            and (scope.get("s") or self.state()).arms[side]["tool"] != "wuji_hand2"
        ):
            raise ValueError("Select a mounted Wuji Hand 2")
        return call(
            "watch",
            channel="monitor",
            kind="hand",
            side=side,
            fingers=fingers,
            window_s=window_s,
            drop_m=drop_m,
            error_rad=error_rad,
            empty=empty,
            enabled=enabled,
        )

    def track(self, cam, box, *, threshold=0.65):
        return call(
            "watch",
            channel="monitor",
            kind="track",
            cam=cam,
            box=box,
            threshold=threshold,
            enabled=box is not None,
        )

    def monitor(self, *, timeout=0, history=False):
        return call("monitor", channel="monitor", timeout=timeout, history=history)

    def launch(self, action, *args, **kwargs):
        global launching, moved
        if action not in MOTIONS or kwargs.get("dry_run"):
            raise ValueError(
                "Expected goto, arc, gripper, hands, write, keyframes or lift"
            )
        launching = True
        try:
            value = getattr(self, action)(*args, **kwargs)
            moved = False
            return value
        finally:
            launching = False

    def _finish(self, op):
        global moved
        result = Result(call(op, channel="monitor"))
        moved = result.motion != "rejected"
        if op == "join" and result.motion != "completed":
            if result.motion == "rejected":
                why = result.get("error") or result.result["why"]
                raise Rejected("Action", why)
            raise RuntimeError(f"Motion {result.motion}: {result.error}")
        return result

    def join(self, *, stop_if=None):
        if stop_if is not None:
            sample = self.monitor()
            while sample["motion"] == "running":
                try:
                    stop = bool(stop_if(sample))
                except Exception:
                    self.interrupt()
                    raise
                if stop:
                    return self.interrupt()
                sample = call("monitor", channel="monitor", next=True)
        return self._finish("join")

    def interrupt(self):
        return self._finish("interrupt")


class Team:
    def peers(self):
        return call("peers", channel="team")

    def broadcast(self, text, image=None):
        return call("broadcast", channel="team", text=text, photo=photo(image))

    def send(self, peer, text, image=None, *, delegate=False):
        return call(
            "send",
            channel="team",
            peer=peer,
            text=text,
            photo=photo(image),
            delegate=delegate,
        )

    def wake(self, peer, text, image=None, *, delegate=True):
        return call(
            "wake",
            channel="team",
            peer=peer,
            text=text,
            photo=photo(image),
            delegate=delegate,
        )

    def sleep(self):
        return call("sleep", channel="team")

    def history(self, peer=None, *, after=0, before=None):
        return call("history", channel="team", peer=peer, after=after, before=before)

    def wait_for(self, after, *, peer=None, timeout=15):
        return call("wait_for", channel="team", peer=peer, after=after, timeout=timeout)


for cls in (SessionRobot, Team):
    for method, function in inspect.getmembers(cls, inspect.isfunction):
        if not method.startswith("_") and method not in ("frame", "resolve_model"):
            setattr(cls, method, traced(function))
display = traced(display)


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
allowed = {name: getattr(builtins, name) for name in names.split()}
allowed["__import__"] = load
allowed["type"] = lambda value: type(value)


def brief(value, digits=5):
    if isinstance(value, dict):
        return {k: brief(v, digits) for k, v in value.items()}
    if isinstance(value, list):
        return [brief(v, digits) for v in value]
    return round(value, digits) if isinstance(value, float) else value


def observe(cam="all", crop=None, *, resized=None):
    """Refresh state. A named camera returns only the requested region, keeping the full frame."""
    global moved, observing
    moved = False
    robot = scope["robot"]
    before = history[-1] if history else {"s": None, "views": {}, "hands": {}}
    previous = before["s"]
    scope.update(s=None, views={}, f=None, hands={}, before=before)
    observing = True
    try:
        state = scope["s"] = robot.state(hands=True)
    finally:
        observing = False
    snapshot = {key: scope[key] for key in ("s", "views", "hands")}
    history.append(snapshot)
    scope["history"] = tuple(history)
    scope.setdefault("start", snapshot)
    print(
        "state t_s",
        state.time,
        "unchanged" if previous and state.time == previous.time else "",
    )
    if state.targets:
        errors = {k: v for k, v in state.error_rad.items() if abs(v) >= 0.001}
        prior_errors = (
            {k: v for k, v in previous.error_rad.items() if abs(v) >= 0.001}
            if previous
            else {}
        )
        if brief(errors, 3) != brief(prior_errors, 3):
            print("target - measured rad", brief(errors))
        missing = state.targets.keys() - state.error_rad.keys()
        if missing:
            print("missing feedback", sorted(missing))
    if (
        not previous
        or state.cameras != previous.cameras
        or state.capabilities != previous.capabilities
    ):
        print(state.capabilities, state.cameras)
    if "lift" in state:
        height = state.lift["height"]
        lift = dict(state.lift)
        if height is not None:
            low, high = lift["range"]
            lift["travel_down"] = height - low
            lift["travel_up"] = high - height
            prior = previous.get("lift", {}).get("height") if previous else None
            if prior is not None and prior != height:
                lift["stationary_target_dz"] = prior - height
        if not previous or state.lift != previous.get("lift"):
            print("lift (m)", brief(lift))
    changed = {
        side: brief(arm)
        for side, arm in state.arms.items()
        if not previous or brief(arm, 4) != brief(previous.arms.get(side), 4)
    }
    if changed:
        print(changed)
    if not previous:
        print("waist+arm order", state.chains)
    for side, names in state.chains.items():
        angles = brief([state.joints.get(n, (None,))[0] for n in names])
        if not previous or brief(angles, 3) != brief(
            [previous.joints.get(n, (None,))[0] for n in names], 3
        ):
            print(side, "rad", angles)
        if not previous:
            print(side, "limits rad", brief([state.limits[n] for n in names]))
    if "posture" in state and (
        not previous or brief(state.posture, 4) != brief(previous.get("posture"), 4)
    ):
        print("FK", brief(state.posture))
    if cam is not None:
        try:
            if cam == "all":
                if crop is not None:
                    raise ValueError("Select a camera for crop")
                views = robot.look("all", tile=True, raw=True, resized=resized)
            else:
                robot._plan_views(cam, crop=crop)
                frame = robot.camera(cam, raw=cam == "head")
                views = {cam: frame}
                robot.look(frame, crop=crop, resized=resized)
                if crop is not None:
                    print(cam, "ROI xywh", crop)
        except (RuntimeError, ValueError, OSError) as exc:
            print("Views unavailable:", exc)
        else:
            scope["views"].update(views)
            first = next(iter(views), None)
            scope["f"] = views.get(first)
            if cam == "all" and robot.backend == "real":
                missing = state.cameras.keys() - views.keys()
                if missing:
                    print("Missing current views", sorted(missing), "f source", first)
            for key, frame in views.items():
                prior = before["views"].get(key)
                if (
                    prior is None
                    or prior.rgb.shape != frame.rgb.shape
                    or prior.sync != frame.sync
                ):
                    print(key, frame.rgb.shape[1::-1], frame.sync)
                if frame.sequence is not None:
                    print(key, f"seq={frame.sequence}")
    for side, arm in state.arms.items():
        if previous:
            old = previous.arms[side]
            if side in changed and "tcp" in arm and "tcp" in old:
                print(
                    side,
                    "delta_xyz_m",
                    np.round(np.subtract(arm["tcp"][:3], old["tcp"][:3]), 5),
                )
            if (
                arm.get("width_m") is not None
                and old.get("width_m") is not None
                and brief(arm["width_m"]) != brief(old["width_m"])
            ):
                print(side, "delta_width_m", round(arm["width_m"] - old["width_m"], 5))
        if arm["tool"] == "wuji_hand2":
            hand = state.hands.get(side)
            if hand is None or hand.angles is None:
                print(side, "hand unavailable:", hand and hand.error)
                continue
            scope["hands"][side] = hand
            prior = before["hands"].get(side)
            summary = {}
            if prior is None:
                summary["angles"] = hand.angles.round(3).tolist()
            else:
                delta = np.abs(hand.angles - prior.angles).max(axis=1)
                if (
                    delta.max() < 0.001
                    and np.array_equal(hand.effort, prior.effort)
                    and np.array_equal(hand.tips, prior.tips)
                ):
                    continue
                summary["max_delta_rad"] = delta.round(3).tolist()
            summary["peak_effort"] = (
                None
                if hand.effort is None
                else np.abs(hand.effort).max(axis=1).round(3).tolist()
            )
            if hand.tips is not None:
                gaps = np.linalg.norm(hand.tips[1:] - hand.tips[0], axis=1)
                summary["thumb_gaps_m"] = gaps.round(4).tolist()
                summary["pinch_center"] = hand.tips[:2].mean(axis=0).round(4).tolist()
                summary["tripod_center"] = hand.tips[:3].mean(axis=0).round(4).tolist()
            else:
                summary["tips"] = None
            print(side, "hand", summary)


scope = {}
history = deque(maxlen=10)
saved_names = set()


def reset():
    global moved
    moved = False
    history.clear()
    saved_names.clear()
    scope.clear()
    scope.update(
        __builtins__=allowed,
        robot=SessionRobot(call=call, display=preview),
        np=np,
        math=math,
        display=display,
        team=Team(),
        observe=observe,
    )


reset()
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


def execute(code, partial=False, keyik=False, auto_observe=True, team=True):
    global automatic
    global prefix, last_value, keyik_enabled
    keyik_enabled = keyik
    if not team:
        scope.pop("team", None)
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
        elif isinstance(last_value, Result) and "images" in last_value:
            pass  # review() already published the sheet and sample count.
        elif last_value is not None:
            print(repr(last_value))
        saved_names.update(skills)
        return json.dumps(skills) if skills else ""
    except Exception as exc:
        prefix = None
        print(
            exc
            if isinstance(exc, Rejected)
            else "".join(traceback.format_exception(exc, limit=-4))
        )
        return None
    finally:
        if not partial:
            prefix, last_value = "", None
            if moved and auto_observe:
                automatic = True
                try:
                    observe()
                except (RuntimeError, ValueError, TimeoutError) as exc:
                    print("Observation incomplete:", exc)
                finally:
                    automatic = False
