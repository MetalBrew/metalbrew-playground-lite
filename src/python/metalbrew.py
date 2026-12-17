from types import SimpleNamespace

from metalbrew_playground.dynamics import Admittance, Dynamics
from metalbrew_sdk._browser import BrowserBackend
from pyodide.ffi import jsnull

robot: SimpleNamespace
__all__ = ["Admittance", "Dynamics", "robot"]


class Joint:
    def __init__(self, backend, index):
        self._backend = backend
        self._index = index

    @property
    def feedback(self):
        backend, i = self._backend, self._index
        if backend.environment == "real":
            row = backend.device_snapshot()["joints"][i]
            if row is None or row is jsnull:
                raise RuntimeError("Missing joint feedback")
            return tuple(row)
        state = backend.read()
        torque = state["torque"]
        return (
            state["qpos"][backend.metadata["qadr"][i]],
            state["qvel"][backend.metadata["dofs"][i]],
            None if torque is None else torque[i],
        )

    @property
    def q(self):
        return self.feedback[0]


def __getattr__(name):
    if name != "robot":
        raise AttributeError(name)
    backend = BrowserBackend()
    info = backend.device_info() if backend.environment == "real" else backend.metadata
    return SimpleNamespace(**{
        joint.removesuffix("_joint"): Joint(backend, i)
        for i, joint in enumerate(info["joints"])
    })
