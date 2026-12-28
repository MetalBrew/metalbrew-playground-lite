import sys

from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.geometry import Pose, rotation_error, rotation_vector
from metalbrew_sdk.jaw import jaw_angle, jaw_width

__all__ = [
    "CameraFrame",
    "Pose",
    "jaw_angle",
    "jaw_width",
    "rotation_error",
    "rotation_vector",
]

if sys.platform != "emscripten":
    from metalbrew_sdk.camera.camera import Cameras
    from metalbrew_sdk.client import (
        ControlSession,
        StateClient,
        available_devices,
        init,
    )

    __all__ += ["Cameras", "ControlSession", "StateClient", "available_devices", "init"]
