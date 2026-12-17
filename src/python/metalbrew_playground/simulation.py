import math
from contextlib import asynccontextmanager
from dataclasses import dataclass

import numpy as np
from metalbrew_sdk._browser import BrowserBackend
from metalbrew_sdk._messages import messages

from ._session import Session
from .camera import CameraFrame
from .geometry import Pose, rotation_error, rotation_vector
from .model import RobotModel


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
        self.camera_names = tuple(metadata["cameras"])
        self.dt = 0.01
        self._in_session = False
        self._stepping = False
        self._moving = False

    def reset(self):
        self.transport.reset()

    def camera_optics(self, *, focal_length=None, focus_distance=None):
        self.transport.cameraOptics(focal_length, focus_distance)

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
        dt = 1 / control_hz
        await self._backend.start(dt, True)
        self.dt = dt
        self._in_session = True
        try:
            yield self
        finally:
            self._in_session = False
            self._backend.stop()

    async def step(self, q=None):
        if self._moving:
            raise RuntimeError(messages["moving"])
        await self._step(q)

    async def _step(self, q):
        if not self._in_session or not self.running:
            raise RuntimeError(messages["session"])
        if self._stepping:
            raise RuntimeError(messages["loop"])
        self._stepping = True
        try:
            if q is not None:
                self._backend.position_command(q)
            await self._backend.cycle()
        finally:
            self._stepping = False

    async def move(
        self, site, target, *, duration=1.5, tolerance=0.003, precision=False
    ):
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError(messages["duration"])
        if not math.isfinite(tolerance) or tolerance <= 0:
            raise ValueError(messages["tolerance"])
        if self._moving or self._stepping:
            raise RuntimeError(messages["loop"])
        if self._in_session:
            await self._move(site, target, duration, tolerance, precision)
        else:
            async with self.session():
                await self._move(site, target, duration, tolerance, precision)

    async def _move(self, site, target, duration, tolerance, precision):
        start = state = self.snapshot()
        initial = actual = self.model.site_pose(site, state.qpos)
        goal = target if isinstance(target, Pose) else Pose(target, initial.rotation)
        if goal.position.shape != (3,) or not np.isfinite(goal.position).all():
            raise ValueError(messages["target"])
        if not np.isfinite(goal.rotation).all():
            raise ValueError(messages["orientation"])
        angle = rotation_error(initial.rotation, goal.rotation)
        self._moving = True
        try:
            while True:
                elapsed = state.time - start.time
                if elapsed >= duration:
                    if (
                        np.linalg.norm(actual.position - goal.position) <= tolerance
                        and np.linalg.norm(
                            rotation_error(actual.rotation, goal.rotation)
                        )
                        <= 0.04
                    ):
                        return
                    if elapsed > duration + 8:
                        raise RuntimeError(messages["timeout"])
                u = min(elapsed / duration, 1)
                blend = u * u * (3 - 2 * u)
                desired = Pose(
                    initial.position + blend * (goal.position - initial.position),
                    rotation_vector(blend * angle) @ initial.rotation,
                )
                q = self.model.fit_pose(site, desired, state.qpos, precision=precision)
                await self._step(q)
                state = self.snapshot()
                if state.time - start.time >= duration:
                    actual = self.model.site_pose(site, state.qpos)
        finally:
            self._moving = False

    def target(self, site=None):
        values = np.asarray(self.transport.target(site).to_py())
        return Pose(values[:3], values[3:])

    @property
    def dragging(self):
        """Whether the user is currently dragging in the simulation viewport."""
        return bool(self.transport.dragging)

    async def capture(self, name, *, depth=True):
        return CameraFrame(await self._backend.capture(name, depth=depth), depth=depth)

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
