from contextlib import asynccontextmanager
from dataclasses import dataclass

import numpy as np
from metalbrew_sdk._browser import BrowserBackend

from ._session import Session
from .camera import Cameras
from .model import RobotModel
from .motion import Motion


@dataclass
class Snapshot:
    time: float
    qpos: np.ndarray
    qvel: np.ndarray
    torque: np.ndarray | None


class Simulation(Session):
    def __init__(self, runtime=None):
        super().__init__()
        self._backend = BrowserBackend() if runtime is None else runtime._connect()
        self.model = RobotModel(self._backend)
        metadata = self._backend.metadata
        self._qadr, self._dofs = metadata["qadr"], metadata["dofs"]
        self.camera = Cameras(self._backend)
        self.motion = Motion(self)
        self.dt = 0.01

    def snapshot(self):
        state = self._backend.read()
        return Snapshot(
            state["time"],
            state["qpos"][self._qadr],
            state["qvel"][self._dofs],
            state["torque"],
        )

    @property
    def running(self):
        return self._backend.running

    @asynccontextmanager
    async def session(self, *, control_hz=100.0):
        if "joint_position" not in self._backend.capabilities:
            raise ValueError("Dynamics sessions use metalbrew_sdk.robot.Runtime")
        if not 10 <= control_hz <= 1000:
            raise ValueError("Control frequency must be within [10, 1000] Hz")
        self.dt = 1 / control_hz
        self._backend.start(self.dt, True, paced=False)
        try:
            yield self
        finally:
            self._backend.stop()

    async def next_cycle(self):
        await self._backend.cycle()

    def apply_joint_torque(self, torque):
        self.transport.externalJoint(np.asarray(torque, dtype=float).tolist())

    def apply_wrench(self, site, force, torque=(0, 0, 0)):
        self.transport.externalWrench(site, list(force), list(torque))

    def external_torque(self):
        return np.array(self.transport.externalTorque().to_py())

    def constraint_reaction(self):
        return np.array(self.transport.constraintReaction().to_py())

    def contacts(self):
        return self.transport.contacts().to_py()
