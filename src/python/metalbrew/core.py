import numpy as np

from .model import RobotModel


class State:
    def __init__(self, values):
        self.time = values["time"]
        self.qpos = values["qpos"].copy()
        self.qvel = values["qvel"].copy()
        self.torque = None if values["torque"] is None else values["torque"].copy()


class Robot:
    def __init__(self, backend, control_hz=100):
        self._backend = backend
        self.capabilities = backend.capabilities
        self.dt = 1.0 / control_hz
        self.model = RobotModel(backend)
        self.home, self.lower, self.upper = (
            self.model.home,
            self.model.lower,
            self.model.upper,
        )
        self.n, self.joints, self.groups = (
            self.model.n,
            self.model.joints,
            self.model.groups,
        )
        from .advanced.camera import Cameras
        from .advanced.motion import Motion

        self.motion = Motion(self)
        self.camera = Cameras(backend)

    @property
    def running(self):
        return self._backend.running

    async def start(self):
        self._backend.start(self.dt)

    def read(self):
        return State(self._backend.read())

    def control_mit(self, kp, kd, position, velocity=0, feedforward=0):
        if "mit" not in self.capabilities:
            raise ValueError("当前后端不支持 MIT 力矩控制")
        command = [
            np.broadcast_to(np.asarray(value, dtype=float), (self.n,))
            for value in (kp, kd, position, velocity, feedforward)
        ]
        if any(not np.all(np.isfinite(row)) for row in command):
            raise ValueError("控制指令必须为有限数值")
        self._backend.control_mit(*command)

    async def next_cycle(self):
        await self._backend.cycle()

    def stop(self):
        self._backend.stop()
