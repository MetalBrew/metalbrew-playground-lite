"""Observation and projection shared by workspace scripts and dedicated RUA sessions."""

import functools
import io

import numpy as np
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.rua import RUA, Result
from metalbrew_sdk.web.bridge import ensure_package

CAMERA_ALIASES = {
    "head_camera": "head",
    "left_wrist_camera": "left",
    "right_wrist_camera": "right",
}


def channel_name(cam):
    return CAMERA_ALIASES.get(cam, cam) if isinstance(cam, str) else cam


def brief(value, digits=5):
    if isinstance(value, dict):
        return {k: brief(v, digits) for k, v in value.items()}
    if isinstance(value, list):
        return [brief(v, digits) for v in value]
    return round(value, digits) if isinstance(value, float) else value


def hand_feedback(state):
    hands = {
        side: hand for side, hand in state.hands.items() if hand.angles is not None
    }
    for hand in hands.values():
        tips = hand.tips
        hand.update(gaps=None, pinch_center=None, tripod_center=None)
        if tips is not None:
            gaps = np.linalg.norm(tips[1:] - tips[0], axis=1)
            hand.update(
                gaps=dict(
                    zip(
                        ("index", "middle", "ring", "little"),
                        gaps.tolist(),
                        strict=True,
                    )
                ),
                pinch_center=tips[:2].mean(axis=0),
                tripod_center=tips[:3].mean(axis=0),
            )
    return hands


def as_image(image):
    ensure_package("PIL")
    from PIL import Image

    if isinstance(image, CameraFrame):
        image = image.rgb
    if not isinstance(image, Image.Image):
        image = Image.fromarray(np.asarray(image, np.uint8))
    return image


def encode_image(picture, *, shared=False, quality=85):
    output = io.BytesIO()
    if not shared and picture.mode == "RGB":
        picture.save(output, format="JPEG", quality=quality)
    else:
        picture.save(output, format="PNG", compress_level=1)
    return output.getvalue()


def model_size(resized):
    if resized is None or resized is False or (type(resized) is int and resized > 0):
        return resized
    raise ValueError(
        "resized expects a positive long edge in pixels or False for native size"
    )


class Projection(Result):
    def __repr__(self):
        return f"Projection({self.camera}, {self.sync}, {len(self.pixels['candidate'])} candidate points)"


class RobotViews(RUA):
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
        xyz = self.request("preview_pose", joints=joints, side=side, hand=hand)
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
        self.display(
            image,
            camera=channel_name(frame.camera),
            instance=frame.instance,
            timestamp=frame.time,
            resized=resized,
        )
        return Projection(camera=frame.camera, sync=frame.sync, xyz=xyz, pixels=pixels)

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

    @functools.wraps(RUA.look)
    def look(self, cam="head", **settings):
        cam = channel_name(cam)
        previous = self.display
        if "resized" in settings:
            self.display = functools.partial(
                previous, resized=model_size(settings.pop("resized"))
            )
        camera = channel_name(cam.camera) if isinstance(cam, CameraFrame) else cam
        self.display = functools.partial(
            self.display,
            camera=camera,
            instance=cam.instance if isinstance(cam, CameraFrame) else None,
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
        if isinstance(cam, str) and cam != "all":
            drawing = {
                key: settings.pop(key)
                for key in ("grid", "marks", "tile")
                if key in settings
            }
            frame = self.camera(cam, **settings)
            self.display = functools.partial(self.display, timestamp=frame.time)
            return super().look(frame, **drawing)
        return super().look(cam, **settings)
