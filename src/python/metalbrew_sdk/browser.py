import json
from importlib.util import find_spec

import numpy as np
from metalbrew_bridge import bridge
from metalbrew_sdk.messages import messages
from pyodide.ffi import can_run_sync, jsnull, run_sync


def require_sync():
    if not can_run_sync():
        raise RuntimeError(messages["sync"])


def wait(method, *args):
    require_sync()
    result = run_sync(method(*args))
    if hasattr(result, "sdkError"):
        raise RuntimeError(result.sdkError)
    return result


def ensure_package(*modules):
    if any(find_spec(name) is None for name in modules):
        from metalbrew_notebook import loadImports

        wait(loadImports, "import " + ", ".join(modules))


class BrowserBackend:
    def __init__(self, *, backend=None, instance=None, model=None):
        device = bridge.bind(backend, instance, model, can_run_sync())
        if hasattr(device, "then"):
            device = run_sync(device)
        if hasattr(device, "sdkError"):
            raise RuntimeError(device.sdkError)
        self.instance = device.id
        self.serial = device.serial
        self.session = None
        self.environment = str(device.environment)
        self.generation = bridge.generation
        self.revision = bridge.revision
        self.metadata = device.meta.to_py()
        self.capabilities = frozenset(device.capabilities.to_py())

    def check(self):
        if (
            self.generation != bridge.generation
            or self.environment != bridge.environment
        ):
            raise RuntimeError(messages["expired"])
        device = bridge.resolve(self.instance, self.serial)
        if self.revision != bridge.revision:
            self.metadata = device.meta.to_py()
            self.revision = bridge.revision
        return device

    @property
    def transport(self):
        return self.check()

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
        self.session = wait(
            self.transport.start,
            dt,
            position_control,
            end_effector,
            json.dumps(options or {}, allow_nan=False),
            body,
            json.dumps(joints),
        )

    def stop(self, *, release=True):
        if self.session is not None:
            session = self.session
            self.session = None
            self.transport.stop(session, release)

    def read(self):
        value = self.transport.read().to_py()
        return {
            key: (
                None
                if item is jsnull or item is None
                else np.asarray(item, dtype=float)
                if isinstance(item, list)
                else item
            )
            for key, item in value.items()
        }

    def cycle(self, fast):
        wait(self.transport.cycle, fast)

    def control_mit(self, *command):
        self.transport.control(*(np.asarray(row).tolist() for row in command))

    def position_command(self, q, torque=None):
        self.transport.positionCommand(
            np.asarray(q, dtype=float).tolist(),
            None if torque is None else torque.tolist(),
        )

    def hand(self, side, value):
        self.transport.hand(
            side, value.tolist() if isinstance(value, np.ndarray) else value
        )

    def tool(self, side):
        if self.environment == "real":
            return self.metadata["tools"][side]
        return self.metadata.get("end_effector")

    def device_state(self, side, kind=None):
        return self.transport.deviceState(side, kind).to_py()

    def device_info(self):
        if self.environment != "real":
            raise ValueError("Device services require the real backend")
        return self.transport.deviceInfo().to_py()

    def device_snapshot(self):
        return self.transport.deviceSnapshot().to_py()

    def lift(self, height):
        if self.environment == "sim":
            wait(self.transport.acquireSimulation)
        self.transport.lift(height)

    def lift_status(self):
        state = self.transport.liftStatus()
        return None if state is None or state is jsnull else state.to_py()

    def bias(self, qpos, qvel, mode, command):
        return np.asarray(
            self.transport.bias(
                None if qpos is None else np.asarray(qpos).tolist(),
                None if qvel is None else np.asarray(qvel).tolist(),
                mode,
                None if command is None else np.asarray(command)[2:4].tolist(),
            ).to_py()
        )

    def base(self):
        base = np.asarray(self.transport.base().to_py())
        return base[:3], base[3:].reshape(3, 3)

    def self_collision(self, q):
        return self.transport.selfCollision(np.asarray(q).tolist())

    def pose(self, site, q, *, jacobian=False):
        return np.asarray(self.transport.pose(site, q.tolist(), jacobian).to_py())

    def capture(self, name, *, depth=True, resolution=None, ev=0):
        return wait(self.transport.camera, name, depth, resolution, ev).to_py()

    def observation(self, name):
        return wait(self.transport.observation, name).to_py()

    def camera_frame(self, name, after, timeout):
        frame = wait(self.transport.cameraFrame, name, after, timeout)
        if frame is None or frame is jsnull:
            return None
        return int(frame.sequence), bytes(frame.jpeg.to_py())

    def camera_jpeg(self, names, timeout):
        jpeg = wait(self.transport.cameraJpeg, list(names), timeout)
        return None if jpeg is None or jpeg is jsnull else bytes(jpeg.to_py())
