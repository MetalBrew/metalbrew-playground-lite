import numpy as np


class Compensation:
    def __init__(self, backend):
        self._backend = backend
        meta = backend.metadata
        self.act_names = tuple(meta["joints"])
        self.act_qadr = np.asarray(meta["qadr"])
        self.act_dofs = np.asarray(meta["dofs"])
        self.control_torque = np.zeros(len(self.act_names))
        self._full_torque = np.zeros(meta["nv"])

    def reset(self):
        self.control_torque.fill(0)
        self._full_torque.fill(0)

    def tau(self, qpos=None, qvel=None, mode="qd", out=None, *, command=None):
        torque = self._full_torque if out is None else out
        if mode == "none":
            torque.fill(0)
            return torque
        if mode not in ("q", "qd"):
            raise ValueError(f"Unknown analytic compensation mode: {mode}")
        result = self._backend.bias(qpos, qvel, mode, command)
        np.copyto(torque, result if out is None else result[self.act_dofs])
        return torque


class Cadence(Compensation):
    def __init__(self, backend):
        if "cadence" not in backend.capabilities:
            raise ValueError("Cadence requires a full supported dynamics model")
        super().__init__(backend)
        self._meta = None
        self._period = 0.001
        self._tick = 0
        self._ready = False

    def reset(self):
        super().reset()
        self._tick = 0
        self._ready = False

    def set_period(self, dt):
        self._period = dt

    async def tau(
        self, qpos=None, qvel=None, mode="qd", out=None, *, command=None, gains=None
    ):
        if mode != "cadence":
            self.reset()
            return super().tau(qpos, qvel, mode, out, command=command)
        if self._meta is None:
            self._meta = await self._backend.cadence_metadata()
            order = {name: index for index, name in enumerate(self.act_names)}
            self._axes = np.array([order[name] for name in self._meta["joint_names"]])
            self._history = np.zeros(
                (self._meta["history"], 2 * len(self._axes)), np.float32
            )
        stride = max(1, round(self._meta["dt"] / self._period))
        if self._tick == 0:
            if command is None:
                current = self._backend.read()
                q = np.asarray(current["qpos"] if qpos is None else qpos)[self.act_qadr]
                dq = np.asarray(current["qvel"] if qvel is None else qvel)[
                    self.act_dofs
                ]
            else:
                q, dq = command[2:4]
            q, dq = q[self._axes], dq[self._axes]
            size = len(self._axes)
            if self._ready:
                self._history[:-1] = self._history[1:]
                sample = self._history[-1]
            else:
                sample = self._history
            sample[..., :size] = q
            sample[..., size:] = dq
            self._ready = True
            torque = await self._backend.cadence(self._history)
            config = self._meta["config"]
            if gains is not None:
                free = np.all(gains[:, self._axes] == 0, axis=0)
                velocity = np.copysign(
                    np.maximum(abs(dq) - config["velocity_noise"], 0), dq
                )
                friction = np.asarray(self._meta["damping"]) * velocity + np.asarray(
                    self._meta["frictionloss"]
                ) * np.tanh(velocity / config["friction_velocity"])
                torque -= free * config["friction_compensation_fraction"] * friction
            limit = np.asarray(self._meta["limits"])
            self.control_torque[self._axes] = np.clip(torque, -limit, limit)
        self._tick = (self._tick + 1) % stride
        if out is None:
            return self.control_torque
        np.copyto(out, self.control_torque)
        return out
