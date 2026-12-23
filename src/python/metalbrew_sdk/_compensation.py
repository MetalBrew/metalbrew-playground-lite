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
