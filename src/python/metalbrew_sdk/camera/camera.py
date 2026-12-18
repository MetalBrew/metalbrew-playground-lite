from io import BytesIO
from time import perf_counter

import numpy as np

from .._browser import BrowserBackend

_CAMERA_NAMES = {
    "observation.images.global": ("head_left_camera", "head_right_camera"),
    "observation.images.left_wrist": ("left_wrist_camera",),
    "observation.images.right_wrist": ("right_wrist_camera",),
}


def decode_jpeg(data: bytes):
    from PIL import Image

    if not data or len(data) > 8 << 20:
        raise ValueError("JPEG image is empty or beyond 8 MiB")
    try:
        with Image.open(BytesIO(data), formats=("JPEG",)) as image:
            if any(not 1 <= value <= 4096 for value in image.size):
                raise ValueError("JPEG image size invalid or beyond 4096")
            return np.asarray(image.convert("RGB"))[:, :, ::-1].copy()
    except OSError as error:
        raise ValueError("Invalid JPEG image") from error


class Cameras:
    def __init__(self, *names, address=None):
        if address is not None:
            raise ValueError("Lite cameras use the active Notebook environment")
        self._backend = BrowserBackend()
        self.names = frozenset(names or _CAMERA_NAMES)
        available = {
            camera.rsplit("/", 1)[-1]: camera
            for camera in self._backend.metadata["cameras"]
        }
        self._cameras = {
            name: tuple(
                available[camera] for camera in candidates if camera in available
            )
            for name, candidates in _CAMERA_NAMES.items()
            if name in self.names
        }
        if self._backend.environment == "real":
            available_names = self._backend.transport.deviceInfo().to_py()["cameras"]
            if not self.names.issubset(available_names):
                raise ValueError("Requested camera is unavailable in this environment")
        elif self.names != self._cameras.keys() or any(
            len(cameras) != len(_CAMERA_NAMES[name])
            for name, cameras in self._cameras.items()
        ):
            raise ValueError("Requested camera is unavailable in this environment")
        self._frames = {}
        self._sequence = dict.fromkeys(self.names, 0)
        self._closed = False

    def __enter__(self):
        if self._closed:
            raise RuntimeError("Camera session must be opened once")
        return self

    def __exit__(self, *_):
        self.close()

    def snapshot(self):
        self._backend.check()
        return self._frames.copy()

    def next_frame(self, name, after_sequence=None, timeout=None):
        if name not in self.names:
            raise KeyError(name)
        if self._closed:
            return None
        if timeout is not None and not 0 <= timeout <= (2**31 - 1) / 1000:
            raise ValueError("Invalid camera timeout")
        if self._backend.environment == "real":
            frame = self._backend.camera_frame(name, after_sequence, timeout)
            if frame is None:
                return None
            sequence, packet = frame
        else:
            packet = self._backend.camera_jpeg(self._cameras[name], timeout)
            if packet is None:
                return None
            sequence = self._sequence[name] + 1
        self._sequence[name] = sequence
        self._frames[name] = packet, perf_counter()
        return sequence, packet

    def close(self):
        self._closed = True
