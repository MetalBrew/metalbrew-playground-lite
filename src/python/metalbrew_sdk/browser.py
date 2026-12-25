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


class SelfCollision(ValueError):
    pass


class BrowserBackend:
    rua = False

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
        self.default_mode = "q" if self.environment == "real" else "qd"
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
                if isinstance(item, (list, memoryview))
                else item
            )
            for key, item in value.items()
        }

    def cycle(self, fast):
        wait(self.transport.cycle, fast)

    def hand(self, side, value):
        self.transport.hand(
            side, value.tolist() if isinstance(value, np.ndarray) else value
        )

    def tool(self, side, *, online=False):
        if self.environment == "real":
            if online and side not in self.metadata["onlineTools"]:
                return None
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
        wait(self.transport.lift, height)

    def lift_status(self):
        state = self.transport.liftStatus()
        return None if state is None or state is jsnull else state.to_py()

    def bias(self, qpos, qvel, mode, command):
        return np.asarray(
            self.transport.bias(
                None if qpos is None else np.asarray(qpos, dtype=float),
                None if qvel is None else np.asarray(qvel, dtype=float),
                mode,
                None
                if command is None
                else np.ascontiguousarray(command[2:4], dtype=float),
            ).to_py()
        )

    def base(self):
        base = np.asarray(self.transport.base().to_py())
        return base[:3], base[3:].reshape(3, 3)

    def check_path(self, start, axes=(), path=None, *, frames=(), jaw=None):
        """Batch the waypoints into one MuJoCo query before submitting any targets."""
        addresses = self.metadata["qadr"].copy()
        values = list(start)
        offsets = []
        if self.rua:
            for side, joints in enumerate(self.metadata["hand_q"]):
                offsets.append(len(values))
                if not joints:
                    continue
                kind = self.tool(("left", "right")[side])
                positions = self.device_state(side, kind)[0]
                addresses.extend(joints)
                values.extend(
                    positions if positions is not None else [np.nan] * len(joints)
                )
        count = len(path) if path is not None else len(frames) + 1
        poses = np.tile(np.asarray(values, float), (count, 1))
        if path is not None:
            poses[:, axes] = path
        for step, frame in enumerate(frames, 1):
            if path is None:
                poses[step] = poses[step - 1]
            for side, changes in frame.items():
                for index, target in changes:
                    column = offsets[side] + index
                    if path is not None:
                        poses[:, column] = np.linspace(values[column], target, count)
                    else:
                        poses[step, column] = target
        if jaw is not None:
            side, target, speed, duration, ramp = jaw
            column = offsets[side]
            delta = target - values[column]
            if np.isfinite(delta) and delta:
                travel = abs(delta) / speed
                t = np.linspace(0, min(duration, travel), 17)
                edge = np.minimum(t, duration - t)
                u = np.where(edge < ramp, edge**2 / (2 * ramp), edge - ramp / 2) / (
                    duration - ramp
                )
                progress = np.union1d(
                    np.linspace(0, 1, count), np.where(t > duration / 2, 1 - u, u)
                )
                index = progress * (count - 1)
                base = np.minimum(index.astype(int), count - 2)
                poses = (
                    poses[base] + np.diff(poses, axis=0)[base] * (index - base)[:, None]
                )
                d = np.minimum(progress, 1 - progress) * (duration - ramp)
                edge = np.where(d < ramp / 2, np.sqrt(2 * ramp * d), d + ramp / 2)
                t = np.where(progress > 0.5, duration - edge, edge)
                poses[:, column] = values[column] + delta * np.minimum(t / travel, 1)
        error = self.transport.selfCollision(addresses, poses, self.rua)
        if error:
            raise SelfCollision(error)

    def pose(self, site, q):
        return np.asarray(self.transport.pose(site, q).to_py())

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
