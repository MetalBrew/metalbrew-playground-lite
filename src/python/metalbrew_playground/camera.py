import numpy as np


class CameraFrame:
    def __init__(self, value, *, depth=True):
        self.time = value["time"]
        self.rgb = np.asarray(value["rgb"], dtype=np.uint8).reshape(
            value["height"], value["width"], 3
        )
        self.depth = (
            np.asarray(value["depth"], dtype=float).reshape(
                value["height"], value["width"]
            )
            if depth
            else None
        )
        self.position = np.asarray(value["position"])
        self.rotation = np.asarray(value["rotation"]).reshape(3, 3)
        self.focal = value["height"] / (2 * np.tan(np.deg2rad(value["fov"]) / 2))

    def deproject(self, pixels):
        if self.depth is None:
            raise ValueError("Capture with depth=True before deprojecting pixels")
        pixels = np.asarray(pixels, dtype=int)
        y, x = pixels[:, 0], pixels[:, 1]
        z = self.depth[y, x]
        local = np.c_[
            (x + 0.5 - self.rgb.shape[1] / 2) * z / self.focal,
            -(y + 0.5 - self.rgb.shape[0] / 2) * z / self.focal,
            -z,
        ]
        return local @ self.rotation.T + self.position
