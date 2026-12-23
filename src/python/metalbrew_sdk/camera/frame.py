from itertools import count

import numpy as np

_frame_ids = count(1)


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
        state_interval=None,
    ):
        self.instance = instance
        self.rgb, self.depth = rgb, depth
        self.sync, self.state_interval = sync, state_interval
        self.position, self.rotation = position, rotation
        self.focal, self.time = focal, time
        self.camera, self.sequence, self.ev = camera, sequence, ev
        self.frame_id = frame_id if frame_id is not None else next(_frame_ids)
        self.principal = (
            (np.array(rgb.shape[1::-1]) - 1) / 2
            if principal is None
            else np.asarray(principal)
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
        return CameraFrame(
            self.rgb[region],
            None if self.depth is None else self.depth[region],
            self.position,
            self.rotation,
            self.focal,
            self.time,
            camera=self.camera,
            instance=self.instance,
            sequence=self.sequence,
            ev=self.ev,
            principal=self.principal - [x, y],
            frame_id=self.frame_id,
            sync=self.sync,
            state_interval=self.state_interval,
        )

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

        from .._browser import ensure_package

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
        xy = (np.atleast_2d(uv) - self.principal) / self.focal
        return np.c_[xy, np.ones(len(xy))] @ self.rotation.T

    def deproject(self, uv):
        if self.depth is None:
            raise ValueError("A calibrated depth frame is required")
        pixels = np.atleast_2d(uv)
        if (
            not np.isfinite(pixels).all()
            or np.any(pixels < 0)
            or np.any(pixels > np.array(self.depth.shape[::-1]) - 1)
        ):
            raise ValueError("Pixel outside frame")
        u, v = np.rint(pixels).astype(int).T
        z = self.depth[v, u, None]
        return self.position + self.rays(uv) * np.where(z > 0, z, np.nan)
