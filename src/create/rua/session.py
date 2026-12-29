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
from time import perf_counter
from types import SimpleNamespace

import numpy as np
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.rua import RUA, Result
from metalbrew_sdk.web.bridge import ensure_package
from pyodide.ffi import run_sync
from rua_session import activity, invoke, publish, reserve

moved = False
launching = False
deciding = False
ik_mode = "off"
observing = False
automatic = False
review_cell = None
long_preview = None
MOTIONS = ("goto", "arc", "hands", "gripper", "write", "keyframes", "lift")
ACTIONS = (*MOTIONS, "write_chain")
CAMERA_ALIASES = {
    "head_camera": "head",
    "left_wrist_camera": "left",
    "right_wrist_camera": "right",
}


def channel_name(cam):
    return CAMERA_ALIASES.get(cam, cam) if isinstance(cam, str) else cam


class Rejected(ValueError):
    def __init__(self, op, why):
        super().__init__(f"{op} rejected before motion: {why}")


def call(op, *, channel=None, **args):
    global moved
    if op in ("goto", "arc"):
        if ik_mode == "off":
            raise ValueError(f"{op} requires IK")
        args["ik"] = ik_mode
    if op == "state" and observing:
        args["observation"] = True
    if "cam" in args:
        cam = args["cam"]
        args["cam"] = (
            [channel_name(c) for c in cam]
            if isinstance(cam, (list, tuple))
            else channel_name(cam)
        )
    payload = json.dumps(
        dict(op=op, **args), allow_nan=False, default=lambda x: x.tolist()
    )
    motion = op in MOTIONS and not args.get("dry_run")
    if deciding and motion:
        raise Rejected(op, "Return the action from policy instead of executing it")
    if motion and review_cell == cell:
        raise Rejected(
            op,
            "Review image pending until this cell ends. "
            "Use show=False for programmatic review and motion in one cell.",
        )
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
            value["images"] = [
                np.frombuffer(im, dtype=np.uint8)
                .reshape(-1, value["decodedWidth"], 4)[:, :, :3]
                .copy()
                for im in result["images"]
            ]
            for row, rgb in zip(value["frames"], value["images"], strict=True):
                row["height"], row["width"] = rgb.shape[:2]
        if motion:
            if isinstance(value, dict) and value.get("submitted") is False:
                raise Rejected(op, value["why"])
            moved = True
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
        picture.save(output, format="JPEG", quality=90 if review else 85)
    else:
        picture.save(output, format="PNG", compress_level=1)
    original = output.getvalue()
    if isinstance(image, CameraFrame):
        camera, timestamp = image.camera, image.time
    metadata = {
        "camera": camera,
        "crop": crop,
        "timestamp": timestamp,
        "automatic": automatic,
        "resized": model_size(resized),
        "tiles": tiles,
        "review": review,
    }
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
        if active:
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


def review_image(rgb, geometry, width, rotate, crop, raw):
    """Undo recording letterbox, then use the same full-frame pixel space as look()."""
    ensure_package("PIL")
    from PIL import Image, ImageOps

    w, h = geometry["resolution"]
    scale = min(rgb.shape[1] / w, rgb.shape[0] / h)
    x = round((rgb.shape[1] - w * scale) / 2)
    y = round((rgb.shape[0] - h * scale) / 2)
    rgb = rgb[y : y + round(h * scale), x : x + round(w * scale)]
    angle = geometry.get("fisheye")
    if angle and not raw:
        frame = CameraFrame(
            rgb,
            camera="head_camera",
            sync="raw",
            calibration=("recorded", None, None, None if angle is True else angle),
        )
        rgb = frame.calibrated().rgb
    if rotate % 4:
        rgb = np.rot90(rgb, -rotate)
        if rotate % 2:
            w, h = h, w
    if crop is not None:
        x, y, dx, dy = crop
        if min(x, y) < 0 or min(dx, dy) <= 0 or x + dx > w or y + dy > h:
            raise ValueError(f"Crop outside rotated source {w}x{h}")
        rgb = rgb[
            math.floor(y * scale) : math.ceil((y + dy) * scale),
            math.floor(x * scale) : math.ceil((x + dx) * scale),
        ]
    return np.asarray(
        ImageOps.pad(Image.fromarray(rgb), (width, round(width * 9 / 16)))
    )


def review_sheet(clip, width):
    ensure_package("PIL")
    from PIL import Image, ImageDraw

    frames, curve = clip["frames"], clip["curve"]
    height = (width * 9 + 8) // 16
    cameras = clip["cameras"]
    multi = len(cameras) > 1
    cols = min(4, len(cameras)) if multi else max(1, math.ceil(math.sqrt(len(frames))))
    bands = math.ceil(len(cameras) / cols)
    rows = (
        (frames[-1]["slot"] + 1) * bands
        if multi and frames
        else math.ceil(len(frames) / cols)
    )
    bottom = rows * (height + 36)
    size = max(420, cols * width)
    sheet = Image.new("RGB", (size, bottom + 50 + 54 * len(clip["sides"])), "#142333")
    draw = ImageDraw.Draw(sheet)
    for i, (frame, rgb) in enumerate(zip(frames, clip["images"], strict=True)):
        index = (
            frame["slot"] * bands * cols + cameras.index(frame["cam"]) if multi else i
        )
        x, y = index % cols * width, index // cols * (height + 36)
        sheet.paste(Image.fromarray(rgb), (x, y))
        draw.text(
            (x + 3, y + height + 1),
            f"#{i + 1} {frame['cam']}"[: width // 6],
            fill="white",
        )
        stamp = (
            f"{frame['time']:.3f} ({frame['t']:+.3f})"
            if width >= 140
            else f"{frame['time']:.3f}"
        )
        draw.text((x + 3, y + height + 16), stamp, fill="#b8eaff")
    lo, hi = clip["from"], clip["to"]
    title = f"t={lo:.3f} to {hi:.3f} s    {clip['origin']}={clip['anchor']:.3f}    now={clip['now']:.3f}"
    draw.text((8, bottom + 4), title, fill="white")

    def time_x(t):
        return 112 + (size - 127) * (t - lo) / max(hi - lo, 0.001)

    for i, side in enumerate(clip["sides"]):
        color = "#60e5d3" if side == "left" else "#ffc368"
        y = bottom + 29 + 54 * i
        hand = clip["tools"][side] == "wuji_hand2"
        draw.text((8, y), side + (" T-I mm" if hand else " gap mm"), fill=color)
        gaps = [
            row[side].get("gaps_m", {}).get("index")
            if hand
            else row[side].get("width_m")
            for row in curve
        ]
        values = [v * 1000 for v in gaps if v is not None]
        if not values:
            draw.text((112, y), "No samples", fill=color)
            continue
        low, high = min(values), max(values)
        draw.text((8, y + 16), f"{low:.2f} - {high:.2f}", fill=color)
        for frame in frames:
            x = time_x(frame["time"])
            draw.line((x, y, x, y + 35), fill="#40566c")
        last = None
        for row, gap in zip(curve, gaps, strict=True):
            if gap is None:
                last = None
                continue
            x = time_x(row["time"])
            point = (x, y + 35 - 35 * (gap * 1000 - low) / max(0.1, high - low))
            if last and row["time"] - last[0] <= 0.15:
                draw.line((last[1], point), fill=color, width=2)
            else:
                draw.point(point, fill=color)
            last = row["time"], point
    for event in clip["events"]:
        x = time_x(event["time"])
        draw.line((x, bottom + 24, x, sheet.height - 18), fill="#ff8c86")
        draw.text((min(x, size - 45), sheet.height - 16), event["id"], fill="#ff8c86")
    return sheet


class Review(Result):
    def __repr__(self):
        return f"Review({len(self.frames)} frames, {len(self.curve)} samples)"


class Projection(Result):
    def __repr__(self):
        return f"Projection({self.camera}, {self.sync}, {len(self.pixels['candidate'])} candidate points)"


class SessionRobot(RUA):
    def preview_pose(
        self, joints=None, *, side="right", hand=None, cam="head", resized=None
    ):
        """Project current and candidate FK into one fixed calibrated view. No collision test."""
        ensure_package("PIL")
        from PIL import Image, ImageDraw

        frame = self.frame(channel_name(cam))
        if frame.sync == "raw":
            frame = frame.calibrated()
        if frame.focal is None or frame.rotation is None or frame.position is None:
            raise ValueError(
                "Use a calibrated frame with base extrinsics or frame.registered(xyz, pixels)"
            )
        xyz = call("preview_pose", joints=joints, side=side, hand=hand)
        image = Image.fromarray(frame.rgb)
        draw = ImageDraw.Draw(image)
        size = max(2, image.width // 400)
        pixels = {}
        for i, (name, color) in enumerate(
            (("current", "#40eaff"), ("candidate", "#ffab35"))
        ):
            uv = pixels[name] = {}
            for key, point in xyz[name].items():
                if ((point - frame.position) @ frame.rotation)[2] > 0.001:
                    uv[key] = tuple(frame.project(point)[0])
            for a, b in (
                ("shoulder", "elbow"),
                ("elbow", "wrist"),
                ("wrist", "tcp"),
                ("tcp", "normal"),
                ("jaw_a", "jaw_b"),
            ):
                if a in uv and b in uv:
                    draw.line([uv[a], uv[b]], fill=color, width=size)
            for key, (x, y) in uv.items():
                draw.ellipse(
                    (x - size, y - size, x + size, y + size),
                    fill=color,
                    outline="black",
                )
                if i and key not in ("shoulder", "elbow"):
                    draw.text(
                        (x + size, y),
                        key,
                        fill=color,
                        stroke_width=1,
                        stroke_fill="black",
                    )
            draw.text(
                (6, 5 + 16 * i), name, fill=color, stroke_width=1, stroke_fill="black"
            )
        preview(image, camera=frame.camera, timestamp=frame.time, resized=resized)
        return Projection(camera=frame.camera, sync=frame.sync, xyz=xyz, pixels=pixels)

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
        cam = channel_name(cam)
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
        rotate = settings.pop("rotate", 0)
        if rotate:
            if isinstance(cam, str):
                if cam == "all":
                    raise ValueError("Select one camera to rotate")
                cam = self.camera(
                    cam,
                    **{k: settings.pop(k) for k in ("raw", "depth") if k in settings},
                )
                self.display = functools.partial(self.display, timestamp=cam.time)
            cam = cam.rotated(rotate)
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
        """Read an onboard CameraFrame by channel or lens name. Use frame.rgb for pixels."""
        return call("onboard", channel="environment", id=name)

    def external_cameras(self):
        return call("list", channel="environment")

    def external(self, id, *, crop=None):
        return call("read", channel="environment", id=id, crop=crop)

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

    def _action(self, action, args, kwargs):
        if action not in ACTIONS or kwargs.get("dry_run"):
            raise ValueError("Expected motion: " + ", ".join(ACTIONS))
        return getattr(self, action)(*args, **kwargs)

    def launch(self, action, *args, **kwargs):
        global launching, moved
        launching = True
        try:
            value = self._action(action, args, kwargs)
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
                    result = self.interrupt()
                    result["stop_events"] = [
                        e["id"] for e in sample["events"] if e.get("alert")
                    ]
                    print(
                        "stop_if",
                        result.motion,
                        "t=",
                        sample["time"],
                        result.stop_events,
                    )
                    return result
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


class RecordingRobot(SessionRobot):
    @traced
    def recording(self):
        return call("recording", channel="recording")

    @traced
    def review(
        self,
        start=None,
        end=None,
        *,
        origin=None,
        action=None,
        event=None,
        interval=None,
        count=12,
        width=384,
        cam=None,
        side=None,
        rotate=0,
        crop=None,
        raw=None,
        samples=None,
        show=True,
    ):
        """Review synchronized video and effector feedback. show=False returns data only."""
        global review_cell
        transform = bool(rotate or crop is not None or raw is False)
        if transform and (not isinstance(cam, str) or cam == "all"):
            raise ValueError("Select one camera to reuse a rotated or cropped view")
        clip = call(
            "review",
            channel="recording",
            start=start,
            end=end,
            origin=origin,
            action=action,
            event=event,
            interval=interval,
            count=count,
            width=width,
            cam=cam,
            side=side,
            transform=transform,
            crop=None if rotate else crop,
            raw=raw,
            samples=samples,
        )
        if not clip.pop("cropped") and transform:
            for i, row in enumerate(clip["frames"]):
                rgb = review_image(
                    clip["images"][i],
                    clip["geometry"][row["cam"]],
                    width,
                    rotate,
                    crop,
                    raw,
                )
                clip["images"][i] = rgb
                row["height"], row["width"] = rgb.shape[:2]
        for name in clip["sides"]:
            if clip["tools"][name] != "wuji_hand2":
                continue
            for row in clip["curve"]:
                point = row[name]
                tips = point.pop("tips", None)
                if tips is not None:
                    tips = np.reshape(tips, (5, 3))
                    gaps = np.linalg.norm(tips[1:] - tips[0], axis=1)
                    point["gaps_m"] = dict(
                        zip(("index", "middle", "ring", "little"), gaps.tolist())
                    )
                for key in ("angles", "target", "effort"):
                    if point.get(key) is not None:
                        point[key] = np.reshape(point[key], (5, 4))
        clip["frame_age_s"] = min((r["ago"] for r in clip["frames"]), default=None)
        clip["curve_age_s"] = clip["curve"][-1]["ago"] if clip["curve"] else None
        clip["shown"] = bool(show and (clip["frames"] or clip["curve"]))
        if not show:
            return Review(clip)
        if clip["shown"]:
            preview(
                review_sheet(clip, width),
                camera=",".join(clip["cameras"]),
                resized=False,
                timestamp=clip["to"],
                review={"origin": clip["origin"], "action": clip.get("action")},
            )
            review_cell = cell
        print(
            "review",
            clip["origin"],
            clip["anchor"],
            "now",
            clip["now"],
            len(clip["frames"]),
            "frames",
            len(clip["curve"]),
            "samples",
            "clipped" if clip["truncated"] else "",
            clip["errors"] or "",
        )
        for name, stats in clip["coverage"].items():
            print(
                name,
                f"{stats['selected']}/{stats['frames']} frames shown",
                stats["first"],
                "to",
                stats["last"],
                "max gap s",
                stats["max_gap_s"],
            )
        for step in clip["actions"]:
            print(
                step["id"],
                step["op"],
                step.get("side", ""),
                step["start"],
                step.get("end", "pending"),
            )
        for entry in clip["events"]:
            print(
                entry["id"],
                entry["time"],
                entry.get("key", ""),
                entry.get("alert") or entry.get("motion"),
                entry.get("action", ""),
                f"+{entry['elapsed']:.3f}s" if "elapsed" in entry else "",
            )
        return Review(clip)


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


class Snapshot(Result):
    def __getattr__(self, name):
        if name not in self and self["s"] is not None and name in self["s"]:
            return self["s"][name]
        return super().__getattr__(name)


reported = {}


def changed(key, value, tolerance=0):
    old = reported.get(key)
    if key in reported:
        if old is None or value is None:
            if old is value:
                return False
        elif tolerance:
            if np.max(np.abs(np.subtract(value, old))) < tolerance:
                return False
        elif old == value:
            return False
    reported[key] = value
    return True


def report_state(state, detail):
    full = detail == "full" or not reported
    if full:
        reported.clear()
    print("state t_s", state.time, "full" if full else "changes")
    if changed("devices", (state.capabilities, state.cameras)):
        print(state.capabilities, state.cameras)
    if full:
        print("waist+arm order", state.chains)
        for side, names in state.chains.items():
            print(side, "limits rad", brief([state.limits[n] for n in names]))
        if "posture" in state:
            print("FK", brief(state.posture))
    if "lift" in state:
        height = state.lift["height"]
        if changed("lift", height, 0.001):
            print("lift (m)", brief(state.lift if full else height))
    angles = {}
    for name in state.limits:
        q = state.joints.get(name, (None,))[0]
        if changed(name, q, math.radians(0.5)):
            angles[name] = q
    if angles:
        print("joints rad", brief(angles, 4))
    errors = {k: round(v, 3) for k, v in state.error_rad.items() if abs(v) >= 0.01}
    if changed("errors", errors) and (errors or not full):
        print("target - measured rad", errors)
    missing = sorted(state.targets.keys() - state.error_rad.keys())
    if changed("missing", missing) and (missing or not full):
        print("missing feedback", missing)
    for side, arm in state.arms.items():
        summary = {}
        status = {k: v for k, v in arm.items() if k not in ("tcp", "width_m", "effort")}
        if changed((side, "status"), status):
            summary.update(status)
        tcp = arm.get("tcp")
        key = (side, "tcp")
        old = reported.get(key)
        if tcp is None or old is None:
            moved_tcp = tcp != old
        else:
            moved_tcp = np.linalg.norm(np.subtract(tcp[:3], old[:3])) >= 0.002 or abs(
                np.dot(tcp[3:], old[3:])
            ) < math.cos(math.radians(0.5))
        if moved_tcp:
            summary["tcp"] = reported[key] = tcp
        for field, threshold in (("width_m", 0.0005), ("effort", 0.05)):
            if field in arm and changed((side, field), arm[field], threshold):
                summary[field] = arm[field]
        if summary:
            print(side, brief(summary, 5))
        if arm["tool"] != "wuji_hand2":
            continue
        hand = state.hands.get(side)
        if hand is None or hand.angles is None:
            if changed((side, "angles"), None):
                print(side, "hand unavailable", hand and hand.error)
            continue
        summary = {}
        key = (side, "angles")
        prior = reported.get(key)
        if changed(key, hand.angles, math.radians(0.5)):
            if prior is None:
                summary["angles"] = hand.angles.round(3).tolist()
            else:
                delta = np.abs(hand.angles - prior).max(axis=1)
                summary["max_delta_rad"] = delta.round(3).tolist()
        peak = None if hand.effort is None else np.abs(hand.effort).max(axis=1)
        if changed((side, "peak"), peak, 0.025):
            summary["peak_effort"] = None if peak is None else peak.round(3).tolist()
        gaps = None if hand.gaps is None else np.fromiter(hand.gaps.values(), float)
        if changed((side, "gaps"), gaps, 0.0005):
            summary["thumb_gaps_m"] = None if gaps is None else gaps.round(4).tolist()
        if full and hand.tips is not None:
            summary["pinch_center"] = hand.pinch_center.round(4).tolist()
            summary["tripod_center"] = hand.tripod_center.round(4).tolist()
        opposition = hand.watch and hand.watch.get("opposition")
        if changed((side, "opposition"), opposition) and (opposition or not full):
            summary["opposition"] = opposition
        if summary:
            print(side, "hand", summary)


def sample(robot, cam=None):
    global observing
    observing = True
    try:
        state = robot.state(hands=True)
    finally:
        observing = False
    hands = {
        side: hand for side, hand in state.hands.items() if hand.angles is not None
    }
    for hand in hands.values():
        tips = hand.tips
        hand.update(gaps=None, pinch_center=None, tripod_center=None)
        if tips is not None:
            gaps = np.linalg.norm(tips[1:] - tips[0], axis=1)
            hand.update(
                gaps=dict(zip(("index", "middle", "ring", "little"), gaps, strict=True)),
                pinch_center=tips[:2].mean(axis=0),
                tripod_center=tips[:3].mean(axis=0),
            )
    views = {}
    if cam is not None:
        channel = channel_name(cam)
        views[cam] = robot.camera(channel, raw=channel == "head")
    return Snapshot(s=state, views=views, hands=hands)


def control(policy, *, steps, cam=None):
    global deciding
    if deciding:
        raise ValueError("Cannot nest control policies")
    if type(steps) is not int or steps < 1 or cam == "all":
        raise ValueError("Expected positive steps and at most one camera")
    robot = scope["robot"]
    staged = inspect.isgeneratorfunction(policy)
    program = last = None
    stages = []
    try:
        for step in range(steps + staged):
            start = perf_counter()
            obs = sample(robot, cam)
            ready = perf_counter()
            deciding = True
            try:
                if staged:
                    try:
                        if program is None:
                            program = policy(obs)
                            command = next(program)
                        else:
                            command = program.send((obs, last))
                    except StopIteration as end:
                        return Result(
                            reason="stop", steps=step, last=last, outcome=end.value, stages=stages
                        )
                    stage, action, kwargs = command
                    if not isinstance(stage, str) or not stage:
                        raise ValueError("Expected a stage name")
                    if step == steps:
                        break
                else:
                    command = policy(obs, last)
                    if command is None:
                        return Result(reason="stop", steps=step, last=last)
                    action, kwargs = command
                    stage = action
            finally:
                deciding = False
            decided = perf_counter()
            del obs
            result = robot._action(action, (), kwargs)
            last = Result(
                stage=stage,
                action=action,
                result=result,
                sample_ms=1000 * (ready - start),
                decision_ms=1000 * (decided - ready),
                action_ms=1000 * (perf_counter() - decided),
            )
            if staged:
                if not stages or stages[-1].stage != stage:
                    stages.append(Result(stage=stage, steps=0, elapsed_ms=0.0))
                stages[-1].steps += 1
                stages[-1].elapsed_ms += (
                    last.sample_ms + last.decision_ms + last.action_ms
                )
            if isinstance(result, dict) and result.get("ok") is False:
                return Result(reason="failed", steps=step + 1, last=last, stages=stages)
        return Result(reason="limit", steps=steps, last=last, stages=stages)
    finally:
        if program is not None:
            deciding = True
            try:
                program.close()
            finally:
                deciding = False


def observe(cam="all", crop=None, *, resized=None, detail="brief"):
    """Refresh full snapshots. Silent reads default to state only."""
    global moved
    if detail not in ("brief", "full", "silent"):
        raise ValueError("Expected detail='brief', 'full' or 'silent'")
    robot = scope["robot"]
    before = history[-1] if history else Snapshot(s=None, views={}, hands={})
    snapshot = sample(robot, cam if detail == "silent" and cam != "all" else None)
    state = snapshot.s
    moved = False
    scope.update(snapshot, f=snapshot.views.get(cam), before=before)
    history.append(snapshot)
    scope["history"] = tuple(history)
    scope.setdefault("start", snapshot)
    if detail == "silent":
        return
    report_state(state, detail)
    if cam is not None:
        try:
            if cam == "all":
                if crop is not None:
                    raise ValueError("Select a camera for crop")
                views = robot.look("all", tile=True, raw=True, resized=resized)
            else:
                channel = channel_name(cam)
                robot._plan_views(channel, crop=crop)
                frame = robot.camera(channel, raw=channel == "head")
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


scope = {}
history = deque(maxlen=10)
saved_names = set()


def reset():
    global moved
    moved = False
    history.clear()
    reported.clear()
    saved_names.clear()
    scope.clear()
    scope.update(
        __builtins__=allowed,
        robot=None,
        np=np,
        math=math,
        display=display,
        team=Team(),
        observe=observe,
        control=control,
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
cell = 1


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
    global automatic
    global prefix, last_value, ik_mode, cell, long_preview
    filename = f"<robot:{cell}>"
    ik_mode = ik
    if scope["robot"] is None:
        cls = RecordingRobot if recording else SessionRobot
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
        return json.dumps(skills) if skills else ""
    except Exception as exc:
        prefix = None
        report_error(exc, filename, code)
        return None
    finally:
        if not partial:
            if long_preview:
                op, duration, timing = long_preview
                long_preview = None
                detail = ""
                if timing:
                    detail = f" Joint-speed limited on {timing['joint_limited']}/{timing['segments']} segments."
                print(
                    f"Longest preview was {op} at {duration:.2f}s.{detail} "
                    "Async execution is available via robot.launch and robot.join(stop_if=predicate)."
                )
            cell += 1
            prefix, last_value = "", None
            if moved and auto_observe:
                automatic = True
                try:
                    observe()
                except (RuntimeError, ValueError, TimeoutError) as exc:
                    print("Observation incomplete:", exc)
                finally:
                    automatic = False
