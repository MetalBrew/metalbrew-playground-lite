import numpy as np

from .._browser import ensure_package
from ..geometry import Pose
from .camera import Cameras, decode_jpeg


class Camera:
    def __init__(self, robot, name):
        self._robot, self._name = robot, name

    def capture(self, *, depth=True):
        backend = self._robot._connect()
        if backend.environment == "real":
            key = "observation.images." + (
                "global"
                if self._name.startswith("head")
                else self._name.removesuffix("_camera")
            )
            ensure_package("PIL")
            with Cameras(key) as cameras:
                frame = cameras.next_frame(key, timeout=2)
                if frame is None:
                    raise TimeoutError(key)
                _, jpeg = frame
            rgb = decode_jpeg(jpeg)[:, :, ::-1]
            if key == "observation.images.global":
                rgb = rgb[:, : rgb.shape[1] // 2]  # Left eye of the stereo pair.
            return CameraFrame(rgb.copy())
        name = next(
            (n for n in backend.metadata["cameras"] if n.split("/")[-1] == self._name),
            None,
        )
        if name is None:
            raise ValueError(f"Unavailable camera: {self._name}")
        origin, R = backend.base()
        value = backend.capture(name, depth=depth)
        size = value["height"], value["width"]
        return CameraFrame(
            np.asarray(value["rgb"], np.uint8).reshape(*size, 3),
            np.asarray(value["depth"], np.float32).reshape(size) if depth else None,
            R.T @ (value["position"] - origin),
            R.T @ np.asarray(value["rotation"]).reshape(3, 3) * [1, -1, -1],
            size[0] / (2 * np.tan(np.deg2rad(value["fov"]) / 2)),
            value["time"],
        )

    def tags(self, *, size=0.024, family="36h11", samples=1, frame=None):
        self._robot._simulation()
        ensure_package("cv2")
        from ._tags import detect

        if (
            not isinstance(samples, int)
            or samples < 1
            or (frame is not None and samples != 1)
        ):
            raise ValueError("Supply one frame or a positive sample count")
        detections = {}
        for _ in range(samples):
            image = frame if frame is not None else self.capture()
            for key, pose in detect(image, size, family).items():
                detections.setdefault(key, []).append(pose)
        result = {}
        for key, values in detections.items():
            center = np.median([v.position for v in values], axis=0)
            nearest = min(values, key=lambda v: np.linalg.norm(v.position - center))
            result[key] = Pose(center, nearest.quaternion)
        return result


class CameraFrame:
    def __init__(
        self, rgb, depth=None, position=None, rotation=None, focal=None, time=None
    ):
        self.rgb, self.depth = rgb, depth
        self.position, self.rotation = position, rotation
        self.focal, self.time = focal, time

    def _repr_png_(self):
        """Show a small color preview without resizing the captured arrays."""
        from io import BytesIO

        try:
            from PIL import Image
        except ImportError:
            return None

        preview = Image.fromarray(self.rgb)
        preview.thumbnail((384, 288))
        output = BytesIO()
        preview.save(output, format="PNG")
        return output.getvalue()

    @property
    def center(self):
        """Pixel coordinates (x, y) at the center of the original image."""
        height, width = self.rgb.shape[:2]
        return width // 2, height // 2

    def rays(self, uv):
        center = (np.array(self.rgb.shape[1::-1]) - 1) / 2
        xy = (np.atleast_2d(uv) - center) / self.focal
        return np.c_[xy, np.ones(len(xy))] @ self.rotation.T

    def deproject(self, uv):
        if self.depth is None:
            raise ValueError("A calibrated depth frame is required")
        u, v = np.atleast_2d(uv).astype(int).T
        return self.position + self.rays(uv) * self.depth[v, u, None]
