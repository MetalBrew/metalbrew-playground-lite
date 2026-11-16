import numpy as np


class CameraFrame:
    def __init__(self, value):
        self.time = value["time"]
        self.rgb = np.asarray(value["rgb"], dtype=np.uint8).reshape(
            value["height"], value["width"], 3
        )
        self.depth = np.asarray(value["depth"], dtype=float).reshape(
            value["height"], value["width"]
        )
        self.position = np.asarray(value["position"])
        self.rotation = np.asarray(value["rotation"]).reshape(3, 3)
        self.focal = value["height"] / (2 * np.tan(np.deg2rad(value["fov"]) / 2))

    def deproject(self, pixels):
        pixels = np.asarray(pixels, dtype=int)
        y, x = pixels[:, 0], pixels[:, 1]
        z = self.depth[y, x]
        local = np.c_[
            (x + 0.5 - self.rgb.shape[1] / 2) * z / self.focal,
            -(y + 0.5 - self.rgb.shape[0] / 2) * z / self.focal,
            -z,
        ]
        return local @ self.rotation.T + self.position


class Cameras:
    def __init__(self, backend):
        self._backend = backend
        self.names = list(backend.metadata["cameras"])

    async def capture(self, name):
        return CameraFrame(await self._backend.capture(name))
