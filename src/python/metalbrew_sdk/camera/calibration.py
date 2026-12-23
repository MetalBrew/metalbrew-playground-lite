"""Shared nominal LV1 optics. Camera links come from the measured robot pose."""

from functools import lru_cache

import numpy as np

from .._browser import ensure_package
from .frame import CameraFrame


@lru_cache(maxsize=1)
def _maps(width, height):
    ensure_package("cv2")
    import cv2

    f = 174.6157089922509 * width / 640
    x, y = (width - 1) / 2, (height - 1) / 2
    k = np.array([[f, 0, x], [0, f, y], [0, 0, 1]])
    return f, cv2.fisheye.initUndistortRectifyMap(
        k, np.zeros(4), np.eye(3), k, (width, height), cv2.CV_16SC2
    )


def calibrated_frame(rgb, camera, sample):
    focal, maps = _maps(*rgb.shape[1::-1])
    import cv2

    position = rotation = None
    if sample.get("link") is not None:
        origin, base, point, link = np.split(np.array(sample["link"]), [3, 12, 15])
        R = base.reshape(3, 3).T
        position = R @ (point - origin)
        rotation = R @ link.reshape(3, 3) * [1, -1, -1]
    return CameraFrame(
        cv2.remap(rgb, *maps, cv2.INTER_LINEAR),
        position=position,
        rotation=rotation,
        focal=focal,
        camera=camera,
        sequence=sample["sequence"],
        sync=sample["sync"],
        state_interval=sample.get("interval"),
    )
