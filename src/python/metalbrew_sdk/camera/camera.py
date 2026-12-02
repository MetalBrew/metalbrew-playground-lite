import asyncio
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
    def __init__(self, *names, address=None, timeout=3.0):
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
        self._timeout = timeout
        self._frames = {}
        self._sequence = dict.fromkeys(self.names, 0)
        self._closed = False
        self._task = None
        self._changed = asyncio.Event()

    async def __aenter__(self):
        if self._closed or self._task is not None:
            raise RuntimeError("Camera session must be opened once")
        self._task = asyncio.create_task(self._record())
        self._task.add_done_callback(self._finished)
        try:
            if self._timeout != 0:
                async with asyncio.timeout(self._timeout):
                    while len(self._frames) < len(self.names):
                        await self._wait()
        except BaseException:
            self.close()
            raise
        return self

    async def __aexit__(self, *_):
        task = self._task
        self.close()
        if task is not None:
            await asyncio.gather(task, return_exceptions=True)

    async def _record(self):
        while not self._closed:
            for name, cameras in self._cameras.items():
                if self._backend.environment == "real":
                    sequence, packet = await self._backend.camera_frame(
                        name, self._sequence[name]
                    )
                    self._sequence[name] = sequence
                else:
                    packet = await self._backend.camera_jpeg(cameras)
                    self._sequence[name] += 1
                self._frames[name] = packet, perf_counter()
                self._notify()
            await asyncio.sleep(1 / 30)

    def _finished(self, _):
        self._notify()

    def _notify(self):
        changed = self._changed
        self._changed = asyncio.Event()
        changed.set()

    async def _wait(self):
        if self._task is None:
            raise RuntimeError("Open the cameras with async with")
        if not self._task.done() and not self._closed:
            await self._changed.wait()
        if self._task.done() and not self._closed:
            self._task.result()

    def snapshot(self):
        self._backend.check()
        return self._frames.copy()

    async def next_frame(self, name, after_sequence=None, timeout=None):
        if name not in self.names:
            raise KeyError(name)
        try:
            async with asyncio.timeout(timeout):
                while not self._closed:
                    if name in self._frames and self._sequence[name] != after_sequence:
                        return self._sequence[name], self._frames[name][0]
                    await self._wait()
        except TimeoutError:
            pass
        return None

    def close(self):
        self._closed = True
        if self._task is not None:
            self._task.cancel()
        self._notify()
