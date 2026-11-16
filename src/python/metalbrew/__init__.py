from .core import Robot, State
from .geometry import Pose, rotation_error, rotation_vector

__all__ = [
    "Pose",
    "Robot",
    "State",
    "create_backend",
    "rotation_error",
    "rotation_vector",
]


def create_backend(backend="sim", *, control_hz=100, model=None):
    if backend != "sim":
        raise ValueError("此运行时提供 sim 后端")
    if not 10 <= control_hz <= 1000:
        raise ValueError("控制频率须在 10–1000 Hz 之间")
    from .backends.browser import BrowserBackend

    return Robot(BrowserBackend(model), control_hz)
