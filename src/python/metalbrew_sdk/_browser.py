import json
from importlib.util import find_spec

import numpy as np
from _metalbrew import bridge
from metalbrew_sdk._messages import messages
from pyodide.ffi import JsException, can_run_sync, jsnull, run_sync


async def _result(operation):
    try:
        return await operation, None
    except JsException as error:
        return None, error


def require_sync():
    if not can_run_sync():
        raise RuntimeError(messages["sync"])


def wait(method, *args):
    require_sync()
    value, error = run_sync(_result(method(*args)))
    if error is not None:
        raise error
    return value


def ensure_package(module):
    if find_spec(module) is None:
        from _metalbrew_notebook import loadImports

        wait(loadImports, f"import {module}")


class BrowserBackend:
    def __init__(self, model=None):
        if (
            model is not None
            and model != bridge.meta.robot
            and model != bridge.meta.robotName
        ):
            raise ValueError(messages["model"])
        self._session = None
        self.environment = str(bridge.environment)
        self.generation = bridge.generation
        self.metadata = bridge.meta.to_py()
        self.capabilities = frozenset(bridge.capabilities.to_py())

    def check(self):
        if self.generation != bridge.generation:
            raise RuntimeError(messages["expired"])

    @property
    def transport(self):
        self.check()
        return bridge

    @property
    def running(self):
        return bool(self.transport.running)

    def start(
        self,
        dt,
        position_control,
        end_effector=None,
        options=None,
        *,
        body=True,
        joints=None,
    ):
        self._session = wait(
            self.transport.start,
            dt,
            position_control,
            end_effector,
            json.dumps(options or {}, allow_nan=False),
            body,
            json.dumps(joints),
        )

    def stop(self, *, release=True):
        if self._session is not None:
            session = self._session
            if release:
                self._session = None
            self.transport.stop(session, release)

    def read(self):
        value = self.transport.read().to_py()
        return {
            key: None
            if item is jsnull or item is None
            else np.asarray(item, dtype=float)
            if isinstance(item, list)
            else item
            for key, item in value.items()
        }

    def cycle(self):
        wait(self.transport.cycle)

    def control_mit(self, *command):
        self.transport.control(*(np.asarray(row).tolist() for row in command))

    def position_command(self, q, torque=None):
        self.transport.positionCommand(
            np.asarray(q, dtype=float).tolist(),
            None if torque is None else torque.tolist(),
        )

    def hand(self, side, value):
        self.transport.hand(side, np.asarray(value, dtype=float).reshape(-1).tolist())

    def device_state(self, side, kind=None):
        return self.transport.deviceState(side, kind).to_py()

    def device_info(self):
        if self.environment != "real":
            raise ValueError("Device services require the real backend")
        return self.transport.deviceInfo().to_py()

    def device_snapshot(self):
        value = self.transport.deviceSnapshot()
        return {} if value is None or value is jsnull else value.to_py()

    def lift(self, height):
        self.transport.lift(height)

    def lift_height(self):
        return float(self.transport.liftHeight())

    def bias(self, qpos, qvel, mode, command):
        return np.asarray(
            self.transport.bias(
                None if qpos is None else np.asarray(qpos).tolist(),
                None if qvel is None else np.asarray(qvel).tolist(),
                mode,
                None if command is None else np.asarray(command).tolist(),
            ).to_py()
        )

    def base(self):
        base = np.asarray(self.transport.base().to_py())
        return base[:3], base[3:].reshape(3, 3)

    def self_collision(self, q):
        return bool(self.transport.selfCollision(np.asarray(q).tolist()))

    def pose(self, site, q):
        return np.array(self.transport.pose(site, np.asarray(q).tolist()).to_py())

    def jacobian(self, site, q):
        return np.array(self.transport.jacobian(site, np.asarray(q).tolist()).to_py())

    def capture(self, name, *, depth=True):
        return wait(self.transport.camera, name, depth).to_py()

    def camera_frame(self, name, after, timeout):
        frame = wait(self.transport.cameraFrame, name, after, timeout)
        if frame is None or frame is jsnull:
            return None
        return int(frame.sequence), bytes(frame.jpeg.to_py())

    def camera_jpeg(self, names, timeout):
        jpeg = wait(self.transport.cameraJpeg, list(names), timeout)
        return None if jpeg is None or jpeg is jsnull else bytes(jpeg.to_py())
