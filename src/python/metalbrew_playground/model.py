import numpy as np
from metalbrew_sdk._messages import messages

from .geometry import Pose


class RobotModel:
    def __init__(self, backend):
        self._backend = backend
        meta = backend.metadata
        self.name = str(meta["robot"])
        self.home = np.array(meta["home"])
        self.n = len(self.home)
        self.groups = meta["groups"]
        self.joints = {name: i for i, name in enumerate(meta["joints"])}
        self.sites = meta["sites"]
        self.bodies = meta["bodies"]
        self.lower = np.array(meta["lower"])
        self.upper = np.array(meta["upper"])

    def site_pose(self, site, qpos):
        value = self._backend.pose(self.sites[site], qpos)
        return Pose(value[:3], value[3:].reshape(3, 3))

    def site_jacobian(self, site, qpos):
        return self._backend.jacobian(self.sites[site], qpos).reshape(6, self.n)

    def fit_pose(self, site, pose, q, *, precision=False):
        if "fit_pose" not in self._backend.capabilities:
            raise ValueError(messages["fit"])
        return self._backend.fit_pose(self.sites[site], pose, q, precision)

    def copy(self):
        return ParameterModel(self._backend)


class ParameterModel:
    def __init__(self, backend):
        self._backend = backend
        self.com = backend.centers_of_mass().copy()

    def gravity(self, qpos):
        return self._backend.model_gravity(qpos, self.com)
