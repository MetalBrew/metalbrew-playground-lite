"""Lite camera adapter. Preserve the SDK frame contract for SIM and non-robot sources."""

from copy import copy
from functools import lru_cache

import numpy as np

from ._frame import CameraFrame as SDKFrame, calibration_maps, jpeg_rgb, opencv

__all__ = ["CameraFrame", "calibration_maps", "jpeg_rgb", "opencv"]


@lru_cache(maxsize=3)
def _maps(w, h, fx, fy, cx, cy, distortion, yaw, pitch):
    from ..geometry import rotation_vector

    cv = opencv()
    source = np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1.0]])
    target = source.copy()
    target[0, 0] = target[1, 1] = (fx + fy) / 2
    rot = rotation_vector([0, np.deg2rad(yaw), 0]) @ rotation_vector(
        [-np.deg2rad(pitch), 0, 0]
    )
    maps = cv.initUndistortRectifyMap(
        source, np.asarray(distortion, float), rot.T, target, (w, h), cv.CV_16SC2
    )
    return rot, maps


class CameraFrame(SDKFrame):
    @classmethod
    def from_packet(cls, packet, camera, instance):
        frame = super().from_packet(packet, camera, instance)
        if packet.get("intrinsics"):
            frame.calibration = (*frame.calibration, packet["intrinsics"])
        return frame

    def calibrated(
        self, *, focal=None, principal=None, distortion=(), fisheye=None, yaw=0, pitch=0
    ):
        """Rectify a full REAL RGB frame using the profile captured with it."""
        if self.sync != "raw" or not self.calibration or len(self.calibration) != 5:
            return super().calibrated(
                focal=focal,
                principal=principal,
                distortion=distortion,
                fisheye=fisheye,
                yaw=yaw,
                pitch=pitch,
            )
        raw = copy(self)
        raw.calibration, profile = self.calibration[:4], self.calibration[4]
        if (
            focal is not None
            or principal is not None
            or len(distortion)
            or fisheye is True
        ):
            return SDKFrame.calibrated(
                raw,
                focal=focal,
                principal=principal,
                distortion=distortion,
                fisheye=bool(fisheye),
                yaw=yaw,
                pitch=pitch,
            )
        w, h = self.rgb.shape[1::-1]
        width, height = profile["size"]
        if w * height != h * width:
            raise ValueError(
                "REAL camera aspect ratio differs from calibration. Use raw=True to inspect."
            )
        scale = w / width
        k = np.array(profile["K"], float)
        fx, fy = np.diag(k)[:2] * scale
        center = (k[:2, 2] + 0.5) * scale - 0.5
        # The SDK performs link to base conversion. Only remap pixels once, below.
        frame = SDKFrame.calibrated(
            raw, focal=(fx + fy) / 2, principal=center, fisheye=False
        )
        rot, maps = _maps(w, h, fx, fy, *center, tuple(profile["D"]), yaw, pitch)
        cv = opencv()
        frame.rgb = cv.remap(self.rgb, *maps, cv.INTER_LINEAR)
        if frame.rotation is not None:
            frame.rotation = frame.rotation @ rot
        return frame
