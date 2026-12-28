import sys
from copy import copy
from functools import lru_cache
from itertools import count

import numpy as np

frame_ids = count(1)


def opencv():
    if browser := sys.modules.get("metalbrew_sdk.browser"):
        browser.ensure_package("cv2")
    import cv2

    return cv2


@lru_cache(maxsize=1)
def calibration_maps(width, height, focal, center, distortion, fisheye, yaw, pitch):
    from ..geometry import rotation_vector

    cv = opencv()
    x, y = center
    k = np.array([[focal, 0, x], [0, focal, y], [0, 0, 1.0]], float)
    d = np.asarray(distortion, float)
    rot = rotation_vector([0, np.deg2rad(yaw), 0]) @ rotation_vector(
        [-np.deg2rad(pitch), 0, 0]
    )
    if not fisheye or not (yaw or pitch):
        init = (
            cv.fisheye.initUndistortRectifyMap
            if fisheye
            else cv.initUndistortRectifyMap
        )
        return rot, init(k, d, rot.T, k, (width, height), cv.CV_16SC2)
    k1, k2, k3, k4 = d
    maps = np.empty((height, width, 2), np.float32)
    axes = rot.astype(np.float32)
    u = (np.arange(width, dtype=np.float32) - x) / focal
    for start in range(0, height, 64):
        block = maps[start : start + 64]
        v = (
            np.arange(start, start + len(block), dtype=np.float32)[:, None] - y
        ) / focal
        a, b, c = (i * u + j * v + t for i, j, t in axes)
        radius = np.hypot(a, b)
        theta = np.arctan2(radius, c)
        r = theta**2
        scale = (
            focal
            * theta
            * (1 + r * (k1 + r * (k2 + r * (k3 + r * k4))))
            / np.maximum(radius, 1e-12)
        )
        block[:, :, 0] = x + a * scale
        block[:, :, 1] = y + b * scale
    return rot, cv.convertMaps(maps, None, cv.CV_16SC2)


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
        angle = value.get("fisheye")
        return cls(
            np.asarray(value["rgb"], np.uint8).reshape(*size, 3),
            np.asarray(value["depth"], np.float32).reshape(size)
            if value.get("depth") is not None
            else None,
            R.T @ (value["position"] - origin),
            R.T @ np.asarray(value["rotation"]).reshape(3, 3) * [1, -1, -1],
            None if angle else size[0] / (2 * np.tan(np.deg2rad(value["fov"]) / 2)),
            value["time"],
            camera=value["name"].split("/")[-1],
            instance=instance,
            ev=value["ev"],
            sync="raw" if angle else "simulation",
            calibration=("simulation", None, None, angle) if angle else None,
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
            calibration=(packet["sync"], packet.get("link"), packet.get("fov"), None),
        )

    def calibrated(
        self, *, focal=None, principal=None, distortion=(), fisheye=None, yaw=0, pitch=0
    ):
        """Rectify RGB with pixel intrinsics and optional virtual view angles in degrees."""
        raw = self.sync == "raw"
        if (
            not raw
            and focal is principal is fisheye is None
            and not (len(distortion) or yaw or pitch)
        ):
            return self
        frame = copy(self)
        h, w = self.rgb.shape[:2]
        head = raw and self.camera == "head_camera"
        if raw:
            if self.calibration is None:
                raise ValueError("Calibrate the full frame before cropping or resizing")
            frame.sync, link, fov, angle = self.calibration
            frame.calibration = None
            if link is not None:
                origin, base, point, axes = np.split(np.asarray(link), [3, 12, 15])
                R = base.reshape(3, 3).T
                frame.position = R @ (point - origin)
                frame.rotation = R @ axes.reshape(3, 3) * [1, -1, -1]
            if head:
                frame.focal = w / angle if angle else 174.6157089922509 * w / 640
            elif fov:
                frame.focal = h / (2 * np.tan(np.deg2rad(fov) / 2))
        if focal is not None:
            frame.focal = float(focal)
        if principal is not None:
            frame.principal = np.asarray(principal, float)
        if fisheye is None:
            fisheye = head
        if fisheye or len(distortion) or yaw or pitch:
            if not frame.focal or frame.depth is not None:
                raise ValueError("Rectification needs RGB and a known focal length")
            cv = opencv()
            rot, maps = calibration_maps(
                w,
                h,
                frame.focal,
                tuple(frame.principal),
                tuple(distortion) or (0.0,) * 4,
                fisheye,
                yaw,
                pitch,
            )
            frame.rgb = cv.remap(self.rgb, *maps, cv.INTER_LINEAR)
            if frame.rotation is not None:
                frame.rotation = frame.rotation @ rot
        return frame

    def registered(self, xyz, pixels):
        """Estimate camera pose from corresponding base landmarks and rectified pixels."""
        cv = opencv()
        points = np.ascontiguousarray(xyz, float)
        uv = np.ascontiguousarray(pixels, float)
        if (
            len(points) < 4
            or points.shape != (len(uv), 3)
            or uv.shape != (len(points), 2)
        ):
            raise ValueError("Supply at least four corresponding XYZ and pixel pairs")
        ok, r, t = cv.solvePnP(points, uv, self.K, None, flags=cv.SOLVEPNP_SQPNP)
        if not ok:
            raise ValueError("Camera pose unavailable")
        frame = copy(self)
        frame.rotation = cv.Rodrigues(r)[0].T
        frame.position = -frame.rotation @ t.ravel()
        return frame

    @property
    def sharpness(self):
        """Relative focus score for the same crop, scale and scene."""
        cv = opencv()
        return float(
            cv.Laplacian(cv.cvtColor(self.rgb, cv.COLOR_RGB2GRAY), cv.CV_32F).var()
        )

    def rotated(self, turns=1):
        """Rotate by clockwise quarter turns, preserving pixel geometry."""
        frame = copy(self)
        for _ in range(turns % 4):
            frame.principal = np.array(
                [frame.rgb.shape[0] - 1 - frame.principal[1], frame.principal[0]]
            )
            frame.rgb = np.rot90(frame.rgb, -1)
            if frame.depth is not None:
                frame.depth = np.rot90(frame.depth, -1)
            if frame.rotation is not None:
                frame.rotation = frame.rotation @ [[0, 1, 0], [-1, 0, 0], [0, 0, 1]]
            frame.calibration = None
        return frame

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
        scale = width / self.rgb.shape[1]
        if scale == 1:
            return self
        cv = opencv()
        frame = copy(self)
        frame.rgb = cv.resize(self.rgb, None, fx=scale, fy=scale)
        if self.depth is not None:
            frame.depth = cv.resize(
                self.depth,
                None,
                fx=scale,
                fy=scale,
                interpolation=cv.INTER_NEAREST_EXACT,
            )
        frame.calibration = None
        if self.focal is not None:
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

        if browser := sys.modules.get("metalbrew_sdk.browser"):
            browser.ensure_package("PIL")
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
