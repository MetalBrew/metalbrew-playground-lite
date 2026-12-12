import json

import numpy as np
from _metalbrew import bridge
from metalbrew_sdk._messages import messages
from pyodide.ffi import jsnull


class BrowserBackend:
    def __init__(self, model=None):
        if bridge.meta.mode == "python":
            raise ValueError(messages["python"])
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

    async def start(
        self,
        dt,
        position_control,
        end_effector=None,
        options=None,
        *,
        body=True,
        joints=None,
    ):
        self._session = await self.transport.start(
            dt,
            position_control,
            end_effector,
            json.dumps(options or {}, allow_nan=False),
            body,
            json.dumps(joints),
        )

    def stop(self, *, release=True):
        if self._session is not None:
            self.transport.stop(self._session, release)
            if release:
                self._session = None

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

    async def cycle(self, *, require_complete=False):
        await self.transport.cycle(require_complete)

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

    async def wrist_ik(self, targets, previous, lift_height, previous_height, policy):
        payload = json.dumps(
            {
                "targets": targets,
                "previous": previous,
                "height": lift_height,
                "previousHeight": previous_height,
                "policy": policy,
            },
            allow_nan=False,
        )
        result = (await self.transport.wristIK(payload)).to_py()
        if result.get("unreachable"):
            raise ValueError("Wrist target is outside the reachable workspace")
        if result["lift"] is jsnull:
            result["lift"] = None
        return result

    def pose(self, site, q):
        return np.array(self.transport.pose(site, np.asarray(q).tolist()).to_py())

    def jacobian(self, site, q):
        return np.array(self.transport.jacobian(site, np.asarray(q).tolist()).to_py())

    def centers_of_mass(self):
        return np.array(self.transport.com().to_py()).reshape(-1, 3)

    def model_gravity(self, q, com):
        return np.array(
            self.transport.gravityModel(
                np.asarray(q).tolist(), com.ravel().tolist()
            ).to_py()
        )

    def fit_pose(self, site, pose, q, precision):
        result = self.transport.fitPose(
            site,
            np.r_[pose.position, pose.rotation.ravel()].tolist(),
            np.asarray(q).tolist(),
            precision,
        )
        return np.array(result.to_py())

    def qp(self, H, f, lower, upper):
        return np.array(
            self.transport.qp(
                np.asarray(H).ravel().tolist(),
                np.asarray(f).tolist(),
                np.asarray(lower).tolist(),
                np.asarray(upper).tolist(),
            ).to_py()
        )

    async def capture(self, name, *, depth=True):
        return (await self.transport.camera(name, depth)).to_py()

    async def camera_frame(self, name, after):
        frame = await self.transport.cameraFrame(name, after)
        return int(frame.sequence), bytes(frame.jpeg.to_py())

    async def camera_jpeg(self, names):
        return bytes((await self.transport.cameraJpeg(list(names))).to_py())
