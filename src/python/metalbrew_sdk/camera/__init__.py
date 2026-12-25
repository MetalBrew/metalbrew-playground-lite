import numpy as np

from ..browser import ensure_package
from ..geometry import Pose
from .frame import CameraFrame


class Camera:
    def __init__(self, robot, name):
        self.robot, self.name = robot, name

    def capture(self, *, depth=True, resolution=None, ev=0, crop=None, raw=False):
        """SIM resolution (width, height), exposure compensation in stops, optional (x,y,w,h) ROI."""
        if resolution is not None:
            resolution = list(resolution)
            if len(resolution) != 2:
                raise ValueError("Expected (width, height)")
        backend = self.robot.connect()
        if backend.environment == "real":
            if resolution is not None or ev:
                raise NotImplementedError(
                    "REAL camera uses device exposure and resolution"
                )
            name = "head_camera" if self.name.startswith("head") else self.name
            channel = (
                "global" if name == "head_camera" else name.removesuffix("_camera")
            )
            key = "observation.images." + channel
            ensure_package("PIL")
            frame = CameraFrame.from_packet(
                backend.observation(key), name, backend.instance
            )
            return (frame if raw else frame.calibrated()).crop(crop)
        lens = "head_camera" if raw and self.name.startswith("head") else self.name
        name = next(
            (n for n in backend.metadata["cameras"] if n.split("/")[-1] == lens),
            None,
        )
        if name is None:
            raise ValueError(f"Unavailable camera: {lens}")
        origin, R = backend.base()
        value = backend.capture(name, depth=depth, resolution=resolution, ev=ev)
        return CameraFrame.from_sim(value, backend.instance, origin, R).crop(crop)

    def tags(self, *, size=0.024, family="36h11", samples=1, frame=None):
        if (
            not isinstance(samples, int)
            or samples < 1
            or (frame is not None and samples != 1)
        ):
            raise ValueError("Supply one frame or a positive sample count")
        if frame is None:
            frame = self.capture()
        ensure_package("cv2")
        from .tags import detect

        if samples == 1:
            return detect(frame, size, family)
        detections = {}
        for i in range(samples):
            for key, pose in detect(
                self.capture() if i else frame, size, family
            ).items():
                detections.setdefault(key, []).append(pose)
        result = {}
        for key, values in detections.items():
            center = np.median([v.position for v in values], axis=0)
            nearest = min(values, key=lambda v: np.linalg.norm(v.position - center))
            result[key] = Pose(center, nearest.quaternion)
        return result
