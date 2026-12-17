import inspect
import math
from contextlib import asynccontextmanager
from types import SimpleNamespace

import numpy as np
from metalbrew_sdk._messages import messages

from ._browser import BrowserBackend
from ._compensation import Compensation
from .eef import EEF_SPECS, EndEffector

DEFAULT_MODE = "qd"
TRANSITION_TIME = 5.0


class RobotState:
    def __init__(
        self,
        robot,
        backend,
        application,
        *,
        dt,
        mode,
        position_control,
        gains,
        comp,
        source,
        use_command_gains,
        body,
        joints,
    ):
        self._backend = backend
        self.names = tuple(backend.metadata["joints"])
        self._joint = {name: index for index, name in enumerate(self.names)}
        self.groups = {
            name: np.asarray(indices, dtype=np.intp)
            for name, indices in backend.metadata["groups"].items()
            if len(indices)
        }
        self.comp = comp
        self._samples = {
            group: (
                comp.act_qadr[indices],
                comp.act_dofs[indices],
                indices,
                np.empty((3, len(indices))),
            )
            for group, indices in {
                None: np.arange(len(self.names)),
                **self.groups,
            }.items()
        }
        self.command = np.zeros((5, len(self.names)))
        if body:
            self.command[:2] = np.array([gains[name] for name in self.names]).T
        self.target = self.command[2]
        self.robot = robot
        self.mode = mode
        self.dt = dt
        self.position_control = position_control
        self._lower = np.asarray(backend.metadata["lower"])
        self._upper = np.asarray(backend.metadata["upper"])
        self._default_gains = self.command[:2].copy()
        if body and not use_command_gains:
            self._default_gains[:] = np.asarray(
                [self.robot.JOINT_KPKD[name] for name in self.names]
            ).T
        self._position_command = np.empty_like(self.command)
        self.feedback: tuple[np.ndarray, np.ndarray, np.ndarray | None] | None = None
        self._source = source
        self._use_command_gains = use_command_gains
        self.online = frozenset()
        self._control_body = body
        self._requested_joints = joints
        self.simulation = backend.environment == "sim"
        self.transitioning = False
        self.transition_target = None
        self.gain = 0.0
        self.phase = None
        self.application = application
        self.applied = self.command.copy()
        self.elapsed = self.active_elapsed = 0.0
        self.index = 0

    def indices(self, names):
        return np.fromiter((self._joint[name] for name in names), dtype=np.intp)

    def read(self, group=None):
        if self.feedback is None:
            raise RuntimeError("Joint feedback is available during an active session")
        self._backend.check()
        qpos, qvel, torque = self.feedback
        if group in self._joint:
            i = self._joint[group]
            return (
                qpos[self.comp.act_qadr[i]],
                qvel[self.comp.act_dofs[i]],
                None if torque is None else torque[i],
            )
        qadr, dofs, indices, result = self._samples[group]
        if torque is None:
            raise RuntimeError(
                "This position environment does not provide actuator torque"
            )
        np.take(qpos, qadr, out=result[0])
        np.take(qvel, dofs, out=result[1])
        np.take(torque, indices, out=result[2])
        return result

    @property
    def q(self):
        self._backend.check()
        result = self._samples[None][3][0]
        if self.feedback is not None:
            np.take(self.feedback[0], self.comp.act_qadr, out=result)
        elif self.simulation:
            np.take(self._backend.read()["qpos"], self.comp.act_qadr, out=result)
        else:
            names = self._backend.device_info()["joints"]
            rows = dict(zip(names, self._backend.device_snapshot()["joints"], strict=True))
            for i, name in enumerate(self.names):
                result[i] = rows[name][0]
        return result

    def hold(self):
        if self.feedback is None:
            raise RuntimeError("Joint feedback is available during an active session")
        self._backend.check()
        np.take(self.feedback[0], self.comp.act_qadr, out=self.target)

    def _read(self):
        values = self._backend.read()
        if self._control_body:
            self.feedback = values["qpos"], values["qvel"], values["torque"]
        return values["time"]


class Runtime:
    def __init__(
        self,
        application="application",
        idle_motion=None,
        *,
        robot=None,
        backend=None,
        state_machine=True,
    ):
        if backend not in (None, "sim", "real"):
            raise ValueError("Choose the sim or real backend")
        self._environment = backend
        if idle_motion is not None:
            raise ValueError("Custom OS idle motion is unavailable in Lite")
        self.application = application
        self.state_machine_enabled = state_machine
        self.settings = SimpleNamespace(control_hz=100.0, default_mode=DEFAULT_MODE)
        self._robot_name = robot
        self._backend = None
        self._control = None
        self._active = False
        self._running = False
        self._shutdown = False
        self._ik_targets = [None, None]
        self._ik_height = None
        self._ik_policy = None
        self._ik_busy = False
        self._eef = None
        self.eef_specs = EEF_SPECS
        self._observe = None
        self._enabled = None

    def _connect(self):
        if self._backend is None:
            backend = BrowserBackend(self._robot_name)
            if (
                self._environment is not None
                and self._environment != backend.environment
            ):
                raise ValueError(
                    "SDK backend does not match the active Notebook environment"
                )
            self._backend = backend
        self._backend.check()
        return self._backend

    def robot(self, name=None):
        backend = self._connect()
        metadata = backend.metadata
        if backend.environment == "real":
            info = backend.device_info()
            if name is not None and name not in (info["robot"], info["model"]):
                raise ValueError("Robot model does not match the current service")
            return SimpleNamespace(
                NAME=info["robot"],
                JOINT_KPKD=dict(zip(info["joints"], info["gains"], strict=True)),
                JOINT_TARGET=dict(
                    zip(metadata["joints"], metadata["joint_targets"], strict=True)
                ),
                BUSES=info["buses"],
                ROBOT_CONFIG=info["robot_config"],
                LIFT_BUS=info["lift_bus"],
            )
        if (
            name is not None
            and name != metadata["robot"]
            and name != metadata["robotName"]
        ):
            raise ValueError("Robot model does not match the current scene")
        return SimpleNamespace(
            NAME=metadata.get("robotName", metadata["robot"]),
            JOINT_KPKD=dict(zip(metadata["joints"], metadata["gains"], strict=True)),
            JOINT_TARGET=dict(
                zip(metadata["joints"], metadata["joint_targets"], strict=True)
            ),
            BUSES=[
                {
                    "key": group,
                    "motors": [{"joint": metadata["joints"][i]} for i in indices],
                }
                for group, indices in metadata["groups"].items()
                if indices
            ],
        )

    def available_joints(self):
        backend = self._connect()
        if backend.environment == "real":
            info = backend.device_info()
            if "registered_joints" not in info:
                raise RuntimeError(messages["service"])
            return tuple(info["registered_joints"])
        return tuple(backend.metadata["joints"])

    def prepare(
        self,
        args=None,
        *,
        robot=None,
        torque_actuator=None,
        gains=None,
        body=True,
        joints=None,
        **options,
    ):
        if self._active:
            raise RuntimeError("Cannot prepare during a control session")
        if args is not None:
            options = vars(args) | options
            body = options.pop("body", body)
            joints = options.pop("joints", joints)
        backend = self._connect()
        names = backend.metadata["joints"]
        if joints is not None:
            joints = (joints,) if isinstance(joints, str) else tuple(joints)
            if not body or not joints or len(set(joints)) != len(joints):
                raise ValueError(messages["selection"])
            if missing := set(joints).difference(names):
                raise ValueError(messages["unknown"].format(", ".join(sorted(missing))))
        if not body and (
            backend.environment != "real"
            or self._eef is None
            or self._eef.spec.type != "wuji_hand2"
        ):
            raise ValueError("Independent hand control requires a real Wuji Hand 2")
        if options.pop("backend", backend.environment) != backend.environment:
            raise ValueError(
                "SDK backend does not match the active Notebook environment"
            )
        if isinstance(robot, str):
            self.robot(robot)
        elif robot is not None and robot.NAME != self.robot().NAME:
            raise ValueError("Robot model does not match the current scene")
        view = options.pop("view", False)
        if view not in (False, True, "web"):
            raise ValueError("Lite renders the simulation in the Notebook")
        name = options.pop("robot", None)
        if name is not None:
            self.robot(name)
        supports_mit = "mit" in backend.capabilities
        mode = options.pop(
            "mode", self.settings.default_mode if supports_mit else "none"
        )
        if not options.pop("comp", True):
            mode = "none"
        if mode not in ("q", "qd", "none"):
            raise ValueError(f"Unknown compensation mode: {mode}")
        position_control = (
            options.pop("position_control", True) and backend.environment == "sim"
        )
        hz = options.pop("control_hz", self.settings.control_hz)
        if not 10 <= hz <= 1000:
            raise ValueError("Control frequency must be within [10, 1000] Hz")
        source = options.pop("compensation_source", "command")
        if source not in ("command", "feedback"):
            raise ValueError(f"Unknown compensation source: {source}")
        use_command_gains = options.pop("use_command_gains", False) or gains is not None
        if options or torque_actuator is not None:
            raise ValueError("Unsupported Lite runtime configuration")
        if not supports_mit and (not position_control or mode != "none"):
            raise ValueError(
                "This environment only supports constraint position control with mode='none'"
            )
        config = self.robot()
        robot_gains = config.JOINT_KPKD
        if body and not set(joints or names) <= robot_gains.keys():
            raise ValueError(messages["mismatch"])
        defaults = (
            dict(zip(names, backend.metadata["gains"], strict=True)) | robot_gains
        )
        control = RobotState(
            config,
            backend,
            self.application,
            dt=1 / hz,
            mode=mode,
            position_control=position_control,
            gains=defaults if gains is None else defaults | gains,
            comp=self.comp(),
            source=source,
            use_command_gains=use_command_gains,
            body=body,
            joints=joints,
        )
        self._control = control
        return control

    @asynccontextmanager
    async def session(
        self,
        control,
        *,
        observe=None,
        running=None,
        before_enable=None,
        initialize=None,
        position_filter=None,
        standby=True,
    ):
        if control is not self._control or self._active:
            raise RuntimeError("Expected a prepared control with no active session")
        backend = self._connect()
        self._shutdown = False
        if position_filter is not None:
            raise ValueError("Use the Playground model for custom simulation filters")
        body = control._control_body
        if before_enable is not None:
            before_enable()
        await backend.start(
            control.dt,
            control.position_control,
            None if self._eef is None else self._eef.spec.type,
            None if self._eef is None else self._eef.options,
            body=body,
            joints=control._requested_joints,
        )
        self._active = True
        self._observe, self._enabled = observe, running
        try:
            control._read()
            if body:
                control.hold()
            if initialize is not None:
                initialize(control)
            if body:
                control.applied[:] = control.command
                control.applied[2] = control.feedback[0][control.comp.act_qadr]
                control.applied[3:] = 0
                control.online = frozenset(control._requested_joints or control.names)
                control.comp.reset()
            control.phase = "idle"
            control.gain = float(not self.state_machine_enabled)
            if self._eef is not None:
                self._eef.start()
            yield control
            if (
                standby
                and body
                and self.state_machine_enabled
                and control.phase == self.application
                and not self.stopped()
            ):
                await self._standby(control)
        finally:
            try:
                if self._eef is not None:
                    self._eef.close()
            finally:
                backend.stop()
                self._active = False
                self._observe = self._enabled = None
                control.phase = control.transition_target = None
                control.gain = 0.0
                control.transitioning = False
                control.feedback = None
                control.online = frozenset()

    def request_shutdown(self):
        self._shutdown = True
        if self._active:
            self._connect().stop(release=False)

    def stopped(self):
        return self._shutdown or (self._enabled is not None and not self._enabled())

    async def run(self, control, step, *, duration=None):
        if not self._active or control is not self._control or self._running:
            raise RuntimeError(
                "Expected an active control session with no running loop"
            )
        if duration is not None and (not math.isfinite(duration) or duration <= 0):
            raise ValueError("Duration must be finite and positive")
        self._running = True
        try:
            now = started = active_started = control._read()
            control.elapsed = control.active_elapsed = 0.0
            control.index = 0
            ramp = (
                control._control_body
                and self.state_machine_enabled
                and control.phase == "idle"
            )
            control.phase = "ramp_up" if ramp else self.application
            control.transitioning = ramp
            control.transition_target = self.application if ramp else None
            origin = control.applied.copy() if ramp else None
            while control._backend.running and not self.stopped():
                control.elapsed = now - started
                if ramp and control.elapsed >= TRANSITION_TIME:
                    ramp = control.transitioning = False
                    control.transition_target = None
                    control.phase = self.application
                    active_started = now
                control.active_elapsed = 0.0 if ramp else now - active_started
                if duration is not None and control.active_elapsed + 1e-9 >= duration:
                    break
                if step is not None:
                    result = step(control)
                    if inspect.iscoroutine(result):
                        result.close()
                        raise TypeError("step must be a synchronous function")
                    if result is False:
                        break
                if self.stopped() or not control._backend.running:
                    break
                blend = self._blend(control.elapsed / TRANSITION_TIME) if ramp else 1.0
                control.gain = blend
                command = (
                    origin + blend * (control.command - origin)
                    if ramp
                    else control.command
                )
                self._write(control, command)
                if not control._backend.running:
                    break
                await control._backend.cycle()
                if not ramp:
                    control.index += 1
                now = control._read()
        finally:
            self._running = False

    @staticmethod
    def _blend(fraction):
        u = min(max(fraction, 0.0), 1.0)
        return u**4 * (35 - 84 * u + 70 * u**2 - 20 * u**3)

    async def _standby(self, control):
        started = control._read()
        origin = control.applied.copy()
        target = origin.copy()
        target[2] = control.feedback[0][control.comp.act_qadr]
        target[3:] = 0
        control.transitioning, control.transition_target = True, "idle"
        while control._backend.running and not self.stopped():
            elapsed = control._read() - started
            blend = self._blend(elapsed / TRANSITION_TIME)
            self._write(control, origin + blend * (target - origin))
            if blend >= 1 or not control._backend.running:
                break
            await control._backend.cycle()

    def _write(self, control, command):
        if not control._control_body:
            assert self._eef is not None
            self._eef.update()
            return
        if not np.isfinite(command).all() or (command[:2] < 0).any():
            raise ValueError("MIT targets must be finite and gains nonnegative")
        real = not control.simulation
        if control.position_control or real:
            np.copyto(control._position_command, command)
            command = control._position_command
            np.clip(command[2], control._lower, control._upper, out=command[2])
            if control.position_control or control._requested_joints is None:
                command[3].fill(0.0)
        if control._requested_joints is not None and control.simulation:
            for name in control.names:
                if name not in control.online:
                    command[:, control._joint[name]] = 0
        if real and not control._use_command_gains:
            command[:2] = control._default_gains
        if control.mode is None:
            torque = command[4]
        else:
            compensation = control.comp
            desired = command if control._source == "command" else None
            torque = compensation.tau(
                mode=control.mode, command=desired, out=compensation.control_torque
            )
        if not control._backend.running:
            return
        if self._eef is not None:
            self._eef.update()
        control.applied[:] = command
        control.applied[4] = torque
        if control.position_control:
            control._backend.position_command(command[2], torque)
        else:
            control._backend.control_mit(*command[:4], torque)
        if self._observe is not None:
            self._observe(control.feedback, control.applied, torque)

    async def control_mit(
        self, *, kp=None, kd=None, dq=0.0, tau=None, duration=1.0, mode=None, **joints
    ):
        if not joints or not math.isfinite(duration) or duration <= 0:
            raise ValueError("Supply joint targets and a finite positive duration")
        if self._connect().environment == "real" and (
            np.any(dq) or (tau is not None and np.any(tau))
        ):
            raise ValueError(
                "Explicit nonzero velocity and feedforward are simulation only"
            )
        if tau is not None and mode not in (None, "none"):
            raise ValueError("Explicit feedforward requires compensation to be off")
        gains = self.robot().JOINT_KPKD
        defaults = np.array([gains[name] for name in joints]).T
        target = np.array(
            np.broadcast_arrays(
                defaults[0] if kp is None else kp,
                defaults[1] if kd is None else kd,
                tuple(joints.values()),
                dq,
                0.0 if tau is None else tau,
            ),
            dtype=float,
        )
        if (
            target.shape != (5, len(joints))
            or not np.isfinite(target).all()
            or (target[:2] < 0).any()
        ):
            raise ValueError("MIT targets must be finite and gains nonnegative")
        control = self.prepare(
            mode="none"
            if tau is not None
            else (self.settings.default_mode if mode is None else mode),
            position_control=False,
            gains=dict(zip(joints, target[:2].T, strict=True)),
            joints=tuple(joints) if self._connect().environment == "real" else None,
        )
        if tau is not None:
            control.mode = None
        axes = control.indices(joints)
        async with self.session(control, standby=False):
            control.hold()
            control.command[:, axes] = target
            await self.run(control, None, duration=duration)

    async def ik(self, *, left=None, right=None, lift_height=None):
        if left is None and right is None:
            raise ValueError("Supply a left or right wrist target")
        if self._ik_busy:
            raise RuntimeError("IK already in progress on this Runtime")
        targets = []
        for side, target in enumerate((left, right)):
            if target is None:
                targets.append(None)
                continue
            pose = np.array(target, dtype=float)
            if pose.shape not in ((3,), (7,)) or not np.isfinite(pose).all():
                raise ValueError(
                    f"{('left', 'right')[side]} wrist requires finite xyz or xyz + wxyz"
                )
            if pose.size == 7:
                norm = math.hypot(*pose[3:])
                if not 0 < norm < math.inf:
                    raise ValueError("Wrist requires a nonzero quaternion")
                pose[3:] = pose[3:] / norm
            targets.append(pose.tolist())
        self._ik_busy = True
        try:
            result = await self._connect().wrist_ik(
                targets, self._ik_targets, lift_height, self._ik_height, self._ik_policy
            )
            self._ik_height = result["lift"]
            self._ik_targets = result["targets"]
            self._ik_policy = result.get("policy")
            return result["angles"]
        finally:
            self._ik_busy = False

    def comp(self):
        return Compensation(self._connect())

    def end_effector(self, spec, robot, *, hands=None):
        if self._active:
            raise RuntimeError("Configure the end effector before opening a session")
        if robot.NAME != self.robot().NAME:
            raise ValueError("Robot model does not match the current scene")
        self._eef = EndEffector(self._connect(), spec, robot=robot, hands=hands)
        return self._eef
