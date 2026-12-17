import numpy as np
from metalbrew_sdk._messages import messages

from ._session import Session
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


class PlanningModel:
    """Offline kinematics and inference. All poses and images are caller inputs."""

    def __init__(self):
        self._session = Session()
        self.home, self.lower, self.upper = np.asarray(self._queries.limits().to_py())

    @property
    def _queries(self):
        return self._session.transport.workcell

    def camera(self, name, q):
        return np.asarray(self._queries.camera(name, q.tolist()).to_py())

    def tool(self, side, q):
        return np.asarray(self._queries.tool(side, q.tolist()).to_py())

    def configure(self, spec):
        self._queries.configure(spec)

    def collision(self, q, grip):
        return self._queries.collision(q.tolist(), grip.tolist())

    async def detect(self, image):
        raw = await self._queries.detect(image.flatten())
        return np.asarray(raw.to_py()).reshape(7, -1)
