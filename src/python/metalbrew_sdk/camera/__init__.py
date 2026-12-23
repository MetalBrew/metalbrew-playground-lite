import numpy as np

from .._browser import ensure_package
from ..geometry import Pose
from .camera import _jpeg_rgb
from .frame import CameraFrame


class Camera:
    def __init__(self, robot, name):
        self._robot, self._name = robot, name

    def capture(self, *, depth=True, resolution=None, ev=0, crop=None, raw=False):
        """SIM resolution (width, height), exposure compensation in stops, optional (x,y,w,h) ROI."""
        if resolution is not None:
            resolution = list(resolution)
            if len(resolution) != 2:
                raise ValueError("Expected (width, height)")
        backend = self._robot._connect()
        if backend.environment == "real":
            if resolution is not None or ev:
                raise NotImplementedError(
                    "REAL camera uses device exposure and resolution"
                )
            key = "observation.images." + (
                "global"
                if self._name.startswith("head")
                else self._name.removesuffix("_camera")
            )
            ensure_package("PIL")
            name = "head_camera" if self._name.startswith("head") else self._name
            if raw:
                packet = backend.camera_frame(key, None, 2)
                if packet is None:
                    raise TimeoutError("Camera unavailable")
                sequence, jpeg = packet
                return CameraFrame(
                    _jpeg_rgb(jpeg), camera=name, instance=backend.instance,
                    sequence=sequence, sync="raw",
                ).crop(crop)
            from .calibration import calibrated_frame

            frame = backend.observation(key)
            image = calibrated_frame(_jpeg_rgb(bytes(frame["jpeg"])), name, frame)
            image.instance = backend.instance
            return image.crop(crop)
        name = next(
            (n for n in backend.metadata["cameras"] if n.split("/")[-1] == self._name),
            None,
        )
        if name is None:
            raise ValueError(f"Unavailable camera: {self._name}")
        origin, R = backend.base()
        value = backend.capture(name, depth=depth, resolution=resolution, ev=ev)
        size = value["height"], value["width"]
        return CameraFrame(
            np.asarray(value["rgb"], np.uint8).reshape(*size, 3),
            np.asarray(value["depth"], np.float32).reshape(size) if depth else None,
            R.T @ (value["position"] - origin),
            R.T @ np.asarray(value["rotation"]).reshape(3, 3) * [1, -1, -1],
            size[0] / (2 * np.tan(np.deg2rad(value["fov"]) / 2)),
            value["time"],
            camera=self._name,
            instance=backend.instance,
            ev=ev,
        ).crop(crop)

    def tags(self, *, size=0.024, family="36h11", samples=1, frame=None):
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
