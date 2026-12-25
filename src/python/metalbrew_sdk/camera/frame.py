from copy import copy
from functools import lru_cache
from itertools import count

import numpy as np

frame_ids = count(1)


@lru_cache(maxsize=2)
def calibration_maps(width, height):
    import cv2

    f = 174.6157089922509 * width / 640
    x, y = (width - 1) / 2, (height - 1) / 2
    k = np.array([[f, 0, x], [0, f, y], [0, 0, 1]])
    return f, cv2.fisheye.initUndistortRectifyMap(
        k, np.zeros(4), np.eye(3), k, (width, height), cv2.CV_16SC2
    )


class CameraFrame:
    def __init__(
        self,
        rgb,
        depth=None,
        position=None,
        rotation=None,
        focal=None,
        time=None,
        *,
        camera=None,
        instance=None,
        sequence=None,
        ev=0,
        principal=None,
        frame_id=None,
        sync="simulation",
        calibration=None,
    ):
        self.instance = instance
        self.rgb, self.depth = rgb, depth
        self.sync = sync
        self.calibration = calibration
        self.position, self.rotation = position, rotation
        self.focal, self.time = focal, time
        self.camera, self.sequence, self.ev = camera, sequence, ev
        self.frame_id = frame_id if frame_id is not None else next(frame_ids)
        self.principal = (
            (np.array(rgb.shape[1::-1]) - 1) / 2
            if principal is None
            else np.asarray(principal)
        )

    @classmethod
    def from_sim(cls, value, instance, origin, R):
        size = value["height"], value["width"]
        return cls(
            np.asarray(value["rgb"], np.uint8).reshape(*size, 3),
            np.asarray(value["depth"], np.float32).reshape(size)
            if value.get("depth") is not None
            else None,
            R.T @ (value["position"] - origin),
            R.T @ np.asarray(value["rotation"]).reshape(3, 3) * [1, -1, -1],
            size[0] / (2 * np.tan(np.deg2rad(value["fov"]) / 2)),
            value["time"],
            camera=value["name"].split("/")[-1],
            instance=instance,
            ev=value["ev"],
        )

    @classmethod
    def from_packet(cls, packet, camera, instance):
        from .camera import jpeg_rgb

        return cls(
            jpeg_rgb(bytes(packet["jpeg"])),
            camera=camera,
            instance=instance,
            sequence=packet["sequence"],
            sync="raw",
            calibration=(packet["sync"], packet.get("link"), packet.get("fov")),
        )

    def calibrated(self):
        """Rectify the original REAL image using its saved pose estimate before cropping."""
        if self.sync != "raw":
            return self
        if self.calibration is None:
            raise ValueError("Calibrate the full frame before cropping")
        sync, link, fov = self.calibration
        position = rotation = None
        if link is not None:
            origin, base, point, axes = np.split(np.asarray(link), [3, 12, 15])
            R = base.reshape(3, 3).T
            position = R @ (point - origin)
            rotation = R @ axes.reshape(3, 3) * [1, -1, -1]
        rgb = self.rgb
        if self.camera == "head_camera":
            from ..browser import ensure_package

            ensure_package("cv2")
            import cv2

            focal, maps = calibration_maps(*rgb.shape[1::-1])
            rgb = cv2.remap(rgb, *maps, cv2.INTER_LINEAR)
        else:
            focal = rgb.shape[0] / (2 * np.tan(np.deg2rad(fov) / 2)) if fov else None
        return CameraFrame(
            rgb,
            position=position,
            rotation=rotation,
            focal=focal,
            time=self.time,
            camera=self.camera,
            instance=self.instance,
            sequence=self.sequence,
            frame_id=self.frame_id,
            sync=sync,
        )

    @property
    def K(self):
        if self.focal is None:
            raise ValueError("Camera calibration unavailable")
        x, y = self.principal
        return np.array([[self.focal, 0, x], [0, self.focal, y], [0, 0, 1.0]])

    def crop(self, roi):
        if roi is None:
            return self
        x, y, w, h = roi
        if (
            min(x, y) < 0
            or min(w, h) <= 0
            or x + w > self.rgb.shape[1]
            or y + h > self.rgb.shape[0]
        ):
            raise ValueError("Crop outside frame")
        region = np.s_[y : y + h, x : x + w]
        frame = copy(self)
        frame.rgb = self.rgb[region]
        if self.depth is not None:
            frame.depth = self.depth[region]
        frame.principal = self.principal - [x, y]
        frame.calibration = None
        return frame

    def resized(self, width):
        from .vision import opencv

        if self.focal is None:
            raise ValueError("Calibrate the full frame before resizing")
        scale = width / self.rgb.shape[1]
        if scale == 1:
            return self
        cv = opencv()
        frame = copy(self)
        frame.rgb = cv.resize(self.rgb, None, fx=scale, fy=scale)
        if self.depth is not None:
            frame.depth = cv.resize(
                self.depth, None, fx=scale, fy=scale, interpolation=cv.INTER_NEAREST_EXACT
            )
        frame.focal = self.focal * scale
        frame.principal = (self.principal + 0.5) * scale - 0.5
        return frame

    def project(self, xyz):
        """Project base-frame points into this (possibly cropped) frame."""
        if self.rotation is None:
            raise ValueError("Camera calibration unavailable")
        p = (np.atleast_2d(xyz) - self.position) @ self.rotation
        if np.any(p[:, 2] <= 0):
            raise ValueError("Point behind camera")
        return p[:, :2] * self.focal / p[:, 2:] + self.principal

    def _repr_png_(self):
        """Show a small color preview without resizing the captured arrays."""
        from io import BytesIO

        from ..browser import ensure_package

        ensure_package("PIL")
        from PIL import Image

        preview = Image.fromarray(self.rgb)
        preview.thumbnail((1152, 1152))
        output = BytesIO()
        preview.save(output, format="PNG")
        return output.getvalue()

    @property
    def center(self):
        """Pixel coordinates (x, y) at the center of this frame."""
        height, width = self.rgb.shape[:2]
        return width // 2, height // 2

    def rays(self, uv):
        if self.rotation is None:
            raise ValueError("Camera calibration unavailable")
        pixels = np.atleast_2d(uv)
        width, height = self.rgb.shape[1::-1]
        if not ((pixels >= 0) & (pixels <= (width - 1, height - 1))).all():
            raise ValueError(f"Pixel outside {width}x{height} frame")
        xy = (pixels - self.principal) / self.focal
        return np.c_[xy, np.ones(len(xy))] @ self.rotation.T

    def deproject(self, uv):
        if self.depth is None:
            raise ValueError("A calibrated depth frame is required")
        rays = self.rays(uv)
        u, v = np.rint(np.atleast_2d(uv)).astype(int).T
        z = self.depth[v, u, None]
        return self.position + rays * np.where(z > 0, z, np.nan)
