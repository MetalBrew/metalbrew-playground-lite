"""Sequential calls for Lite notebooks. The asynchronous SDK owns all I/O."""

from functools import wraps
from inspect import iscoroutinefunction, ismethod

from pyodide.ffi import can_run_sync, run_sync

from ._arm import Arm, Gripper, Hand
from ._browser import BrowserBackend
from ._messages import messages
from .camera import Camera, Cameras as AsyncCameras
from .lift.lift import Lift
from .robot import Joint, Robot as AsyncRobot


async def _result(operation):
    # Keep caught SDK errors out of the notebook's unhandled-task diagnostics.
    try:
        return await operation, None
    except Exception as error:
        return None, error


def _blocking(method):
    @wraps(method)
    def call(*args, **kwargs):
        # Check before creating a coroutine or sending a device command.
        if not can_run_sync():
            raise RuntimeError(messages["sync"])
        value, error = run_sync(_result(method(*args, **kwargs)))
        if error is not None:
            raise error
        return value

    return call


class _Session:
    def __init__(self, session):
        self._session = session

    def __enter__(self):
        return _blocking(self._session.__aenter__)()

    def __exit__(self, *exc):
        return _blocking(self._session.__aexit__)(*exc)


class _Device:
    """Keep the same SDK objects, attributes and method signatures in both modes."""

    def __init__(self, device):
        object.__setattr__(self, "aio", device)

    def __dir__(self):
        return sorted(set(dir(self.aio)) | set(super().__dir__()))

    def __setattr__(self, name, value):
        setattr(self.aio, name, value)

    def __getattr__(self, name):
        if name == "q" and isinstance(self.aio, Joint):
            return self.aio.angle
        value = getattr(self.aio, name)
        if isinstance(value, (Arm, Camera, Gripper, Hand, Joint, Lift)):
            return _Device(value)
        if ismethod(value) and iscoroutinefunction(value):
            return _blocking(value)
        return value


class Robot(_Device):
    """Bind to the currently selected robot. Use robot.aio for async calls."""

    def __init__(self, *, backend=None):
        if backend is None:
            backend = BrowserBackend.environment_name()
        super().__init__(AsyncRobot(backend=backend))
        self.aio._connect()

    def read(self, name=None):
        return self.aio._snapshot(name)

    def motion(self):
        return _Session(self.aio.motion())

    def session(self, **options):
        return _Session(self.aio.session(**options))


class Cameras(AsyncCameras):
    __enter__ = _blocking(AsyncCameras.__aenter__)
    __exit__ = _blocking(AsyncCameras.__aexit__)
    next_frame = _blocking(AsyncCameras.next_frame)
