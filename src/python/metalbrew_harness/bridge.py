"""Adapter for SDK calls and image transfer to the browser."""

import base64
import io
import json
from contextvars import ContextVar

import numpy as np
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.web.bridge import ensure_package
from pyodide.ffi import run_sync
from rua_session import invoke, publish, reserve

scope = {}
cell = 1
background = ContextVar("background", default=None)
deciding = ContextVar("deciding", default=False)
moved = False
launching = False
ik_mode = "off"
observing = ContextVar("observing", default=False)
automatic = False
review_cell = None
compact_cell = None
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
    if op == "state" and observing.get():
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
    if deciding.get() and motion:
        raise Rejected(op, "Return the action from policy instead of executing it")
    if (motion or op == "control") and review_cell == cell and not background.get():
        raise Rejected(
            op,
            "Review image pending until this cell ends. "
            "Use show=False for programmatic review and motion in one cell.",
        )
    if launching and motion:
        channel = "launch"
        motion = False
    job = background.get()
    if job and op == "recall":
        raise ValueError("Recall images from a foreground cell")
    if job and channel != "monitor":
        job.check_cancelled()
    result = run_sync(invoke(payload, channel, job is not None)).to_py()
    if job and channel != "monitor":
        job.check_cancelled()
    if "error" in result:
        if motion or op == "wait":
            if result.get("submitted") is False:
                raise Rejected(op, result["error"])
            if not job:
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
            if not job:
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
    if background.get():
        raise ValueError("Display images from a foreground cell")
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
