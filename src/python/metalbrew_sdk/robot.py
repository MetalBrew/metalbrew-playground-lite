import inspect
import math
from contextlib import contextmanager
from functools import cached_property
from types import SimpleNamespace

import numpy as np
from metalbrew_sdk._messages import messages
from pyodide.ffi import jsnull

from ._arm import Arm
from ._browser import BrowserBackend, require_sync
from ._compensation import Compensation
from .camera import Camera
from .eef import EEF_SPECS, EndEffector
from .geometry import Pose
from .lift.lift import Lift

sim: "Robot"
real: "Robot"

__all__ = ["Pose", "Robot", "real", "sim"]


def __getattr__(name):
    if name in ("sim", "real"):
        return Robot(backend=name)
    raise AttributeError(name)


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
        start_zero,
        gains,
        comp,
        source,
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
        self.start_zero = start_zero
        self._lower = np.asarray(backend.metadata["lower"])
        self._upper = np.asarray(backend.metadata["upper"])
        self.feedback: tuple[np.ndarray, np.ndarray, np.ndarray | None] | None = None
        self._source = source
        self.online = frozenset()
        self._control_body = body
        self._requested_joints = joints
        self.simulation = backend.environment == "sim"
        self._passive = (
            self.indices(name for name in self.names if name not in joints)
            if self.simulation and joints is not None
            else None
        )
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
            rows = dict(
                zip(names, self._backend.device_snapshot()["joints"], strict=True)
            )
            for i, name in enumerate(self.names):
                row = rows[name]
                result[i] = np.nan if row is None or row is jsnull else row[0]
        return result

    def hold(self):
        if self.feedback is None:
            raise RuntimeError("Joint feedback is available during an active session")
        self._backend.check()
        np.take(self.feedback[0], self.comp.act_qadr, out=self.target)

    def check_target(self, name, angle):
        """Validate a joint target in radians without changing the command."""
        i = self._joint[name]
        if not math.isfinite(angle) or not self._lower[i] <= angle <= self._upper[i]:
            raise ValueError(f"Target outside joint limits: {name}")

    def _read(self):
        values = self._backend.read()
        if self._control_body:
            self.feedback = values["qpos"], values["qvel"], values["torque"]
        return values["time"]


class Joint:
    def __init__(self, robot, name):
        self.robot, self.name = robot, name

    @property
    def angle(self):
        return float(self.robot.read(self.name)[0])

    @property
    def target(self):
        """Commanded angle in radians during a control session."""
        state = self._state()
        return float(state.target[state._joint[self.name]])

    @target.setter
    def target(self, angle):
        state = self._state()
        state.check_target(self.name, angle)
        state.target[state._joint[self.name]] = angle

    def _state(self):
        if not self.robot._active:
            raise RuntimeError("Joint targets require an active robot session")
        state = self.robot._control
        if self.name not in state.online:
            raise RuntimeError(f"Joint not controlled: {self.name}")
        return state

    @property
    def gravity(self):
        """Torque in N·m needed to hold this joint against gravity."""
        comp = self.robot.comp()
        index = comp.act_names.index(self.name)
        return float(comp.tau(mode="q")[comp.act_dofs[index]])

    def move(self, angle, *, duration=1.0):
        return float(self.robot.write(duration=duration, **{self.name: angle})[0])


class Tool:
    def __init__(self, robot):
        self._robot = robot

    def init(self, name, *, hands=None):
        robot = self._robot
        if robot._active:
            raise RuntimeError("Configure the end effector before opening a session")
        if name not in EEF_SPECS:
            raise ValueError(f"Unknown tool: {name}")
        robot._eef = EndEffector(
            robot._connect(), EEF_SPECS[name], robot=robot.model, hands=hands
        )
        return robot._eef

    def __getattr__(self, name):
        if self._robot._eef is None:
            raise RuntimeError("Call robot.eef.init() first")
        return getattr(self._robot._eef, name)


class Robot:
    def __init__(self, *, backend=None):
        self._backend = BrowserBackend()
        if backend is not None and backend != self._backend.environment:
            raise ValueError(
                "SDK backend does not match the active Notebook environment"
            )
        self.state_machine_enabled = self._backend.environment == "real"
        self.application = "application"
        self.control_hz = 100.0
        self.default_mode = DEFAULT_MODE
        self._active = self._running = self._shutdown = False
        self._observe = self._enabled = None
        self._control = self._eef = None
        self._joints = {}
        self.eef = Tool(self)
        self.left, self.right = Arm(self, 0), Arm(self, 1)
        self.head = Camera(self, "head_left_camera")

    @cached_property
    def lift(self):
        return Lift(self)

    def init(self, model=None, ip=None):
        if self._active:
            raise RuntimeError("Robot is busy")
        if ip is not None:
            raise ValueError("Choose the connection in Playground")
        self.model = self._model(model)
        self.__dict__.pop("lift", None)
        self._control = self._eef = None
        self._joints.clear()

    @cached_property
    def model(self):
        return self._model()

    def __getattr__(self, name):
        if not name.startswith("_"):
            joint = name.removesuffix("_joint") + "_joint"
            if joint in self.model.JOINT_KPKD:
                if joint not in self._joints:
                    self._joints[joint] = Joint(self, joint)
                return self._joints[joint]
        raise AttributeError(name)

    def read(self, name=None):
        backend = self._connect()
        key = None if name is None else name.removesuffix("_joint") + "_joint"
        if self._active and self._control._control_body:
            state = self._control
            if key is not None:
                if key not in state.online:
                    raise RuntimeError(f"Joint feedback unavailable: {key}")
                return state.read(key)
            return {
                joint: state.read(joint)
                for joint in state.names
                if joint in state.online
            }
        if backend.environment == "real":
            names = backend.device_info()["joints"]
            rows = backend.device_snapshot()["joints"]
            if key is not None:
                row = rows[names.index(key)]
                if row is None or row is jsnull:
                    raise RuntimeError(f"Joint feedback unavailable: {key}")
                return tuple(row[:3])
            return {
                joint: tuple(row[:3])
                for joint, row in zip(names, rows, strict=True)
                if row is not None and row is not jsnull
            }
        meta = backend.metadata
        values = backend.read()
        torque = values["torque"]

        def sample(index):
            return (
                float(values["qpos"][meta["qadr"][index]]),
                float(values["qvel"][meta["dofs"][index]]),
                None if torque is None else float(torque[index]),
            )

        if key is not None:
            return sample(meta["joints"].index(key))
        return {joint: sample(i) for i, joint in enumerate(meta["joints"])}

    def _simulation(self):
        backend = self._connect()
        if backend.environment != "sim":
            raise NotImplementedError(
                "This operation currently requires the SIM backend"
            )
        return backend

    def _angles(self):
        backend = self._simulation()
        return backend.read()["qpos"][backend.metadata["qadr"]]

    def fk(self, side, joints=None):
        """Wrist pose in the robot base frame, with optional angle overrides."""
        if side not in ("left", "right"):
            raise ValueError("Expected left or right")
        q = self._angles()
        if joints is not None:
            names = self._connect().metadata["joints"]
            for name, value in joints.items():
                if not np.isfinite(value):
                    raise ValueError("Expected finite angles")
                q[names.index(name.removesuffix("_joint") + "_joint")] = value
        return getattr(self, side)._pose(q, wrist=True)

    def pose(self, *, left=None, right=None, lift_height=None):
        """Solve for wrist angles without commanding either arm."""
        if left is None and right is None:
            raise ValueError("Supply a left or right wrist target")
        backend = self._simulation()
        if lift_height is not None:
            lift = backend.metadata.get("lift")
            if not lift or not lift["range"][0] <= lift_height <= lift["range"][1]:
                raise ValueError("Invalid lift height")
            # Wrist and base translate together. The base-relative target is unchanged.
        q = self._angles()
        result = {}
        for arm, goal in ((self.left, left), (self.right, right)):
            if goal is not None:
                q = arm._solve(q, goal, wrist=True)
                result.update(
                    {backend.metadata["joints"][i]: float(q[i]) for i in arm._axes}
                )
        return result

    @contextmanager
    def motion(self):
        self._simulation()
        if self._active:
            raise RuntimeError("Robot is busy")
        if (
            self._eef is None
            and self._backend.metadata.get("end_effector") == "gripper"
        ):
            self.eef.init("gripper")
        self.prepare()
        with self.session(standby=False) as state:
            yield state

    @contextmanager
    def _motion(self):
        self._simulation()
        if self._running:
            raise RuntimeError("A control loop is already running")
        if self._active:
            yield self._control
        else:
            with self.motion() as control:
                yield control

    def _tick(self):
        state = self._control
        self._write(state, state.command)
        state._backend.cycle()
        state._read()

    def _connect(self):
        self._backend.check()
        return self._backend

    def _model(self, name=None):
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
            self._model(robot)
        elif robot is not None and robot.NAME != self.model.NAME:
            raise ValueError("Robot model does not match the current scene")
        view = options.pop("view", False)
        if view not in (False, True, "web"):
            raise ValueError("Lite renders the simulation in the Notebook")
        name = options.pop("robot", None)
        if name is not None:
            self._model(name)
        supports_mit = "mit" in backend.capabilities
        mode = options.pop("mode", self.default_mode if supports_mit else "none")
        if not options.pop("comp", True):
            mode = "none"
        if mode not in ("q", "qd", "none"):
            raise ValueError(f"Unknown compensation mode: {mode}")
        position_control = options.pop("position_control", True)
        start_zero = options.pop("start_zero", False)
        hz = options.pop("control_hz", self.control_hz)
        if not 10 <= hz <= 1000:
            raise ValueError("Control frequency must be within [10, 1000] Hz")
        source = options.pop("compensation_source", "command")
        if source not in ("command", "feedback"):
            raise ValueError(f"Unknown compensation source: {source}")
        if options or torque_actuator is not None:
            raise ValueError("Unsupported Lite runtime configuration")
        if not supports_mit and (
            not position_control or mode != "none" or gains is not None
        ):
            raise ValueError(
                "This environment only accepts position targets with mode='none'"
            )
        config = self.model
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
            start_zero=start_zero,
            gains=defaults if gains is None else defaults | gains,
            comp=self.comp(),
            source=source,
            body=body,
            joints=joints,
        )
        self._control = control
        return control

    @contextmanager
    def session(
        self,
        *,
        observe=None,
        running=None,
        before_enable=None,
        initialize=None,
        position_filter=None,
        standby=True,
    ):
        if self._active:
            raise RuntimeError("Robot is busy")
        control = self._control or self.prepare()
        backend = self._connect()
        self._shutdown = False
        if position_filter is not None:
            raise ValueError("Use the Playground model for custom simulation filters")
        body = control._control_body
        require_sync()
        if before_enable is not None:
            before_enable()
        backend.start(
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
                control.online = frozenset(control._requested_joints or control.names)
            if initialize is not None:
                initialize(control)
            if body:
                if control.start_zero:
                    control.target.fill(0.0)
                elif initialize is None:
                    control.hold()
                control.applied[:] = control.command
                control.applied[2] = control.feedback[0][control.comp.act_qadr]
                control.applied[3:] = 0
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
                self._standby(control)
        finally:
            try:
                if self._eef is not None:
                    self._eef.close()
            finally:
                self._active = False
                self._observe = self._enabled = None
                control.phase = control.transition_target = None
                control.gain = 0.0
                control.transitioning = False
                control.feedback = None
                control.online = frozenset()
                backend.stop()

    def request_shutdown(self):
        self._shutdown = True
        if self._active:
            self._connect().stop(release=False)

    def stopped(self):
        return self._shutdown or (self._enabled is not None and not self._enabled())

    def run(self, step=None, *, duration=None, **session):
        with self.session(**session):
            self.loop(step, duration=duration)

    def loop(self, step=None, *, duration=None):
        control = self._control
        if not self._active or self._running:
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
            if control.start_zero and control._control_body:
                control.command[2:4].fill(0.0)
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
                control._backend.cycle()
                if not ramp:
                    control.index += 1
                now = control._read()
        finally:
            self._running = False

    @staticmethod
    def _blend(fraction):
        u = min(max(fraction, 0.0), 1.0)
        return u**4 * (35 - 84 * u + 70 * u**2 - 20 * u**3)

    def _standby(self, control):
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
            control._backend.cycle()

    def _write(self, control, command):
        if not control._control_body:
            assert self._eef is not None
            self._eef.update()
            return
        if control.simulation and (
            not np.isfinite(command).all() or (command[:2] < 0).any()
        ):
            raise ValueError("MIT targets must be finite and gains nonnegative")
        if not control._backend.running:
            return
        control.applied[:] = command
        command = control.applied
        if control.position_control:
            np.clip(command[2], control._lower, control._upper, out=command[2])
            command[3].fill(0.0)
        passive = control._passive
        if passive is not None:
            command[:, passive] = 0
            command[2, passive] = control.q[passive]
        if control.mode is None:
            torque = command[4]
        else:
            compensation = control.comp
            desired = command if control._source == "command" else None
            torque = compensation.tau(
                mode=control.mode, command=desired, out=compensation.control_torque
            )
        if passive is not None:
            torque[passive] = 0
        if self._eef is not None:
            self._eef.update()
        command[4] = torque
        if control.position_control:
            control._backend.position_command(
                command[2], torque if control.simulation else None
            )
        else:
            control._backend.control_mit(*command[:4], torque)
        if self._observe is not None:
            self._observe(control.feedback, control.applied, torque)

    def home(self, *, duration=1.0):
        """Move body joints to the scene's starting pose without resetting props."""
        meta = self._simulation().metadata
        targets = dict(zip(meta["joints"], meta["home"], strict=True))
        return self.write(duration=duration, **targets)

    def write(self, *, kp=None, kd=None, dq=None, tau=None, duration=1.0, **joints):
        if not joints or not math.isfinite(duration) or duration <= 0:
            raise ValueError("Supply joint targets and a finite positive duration")
        backend = self._connect()
        names = [n.removesuffix("_joint") + "_joint" for n in joints]
        if len(set(names)) != len(names):
            raise ValueError("Duplicate joint")
        if "mit" not in backend.capabilities and any(
            v is not None for v in (kp, kd, dq, tau)
        ):
            raise ValueError("This model accepts position targets only")
        command = np.zeros((5, len(names)))
        gains = self.model.JOINT_KPKD
        command[:2] = np.array([gains[name] for name in names]).T
        command[2] = tuple(joints.values())
        for i, v in ((0, kp), (1, kd), (3, dq), (4, tau)):
            if v is not None:
                command[i] = v
        if not np.isfinite(command).all() or (command[:2] < 0).any():
            raise ValueError("Expected finite targets and nonnegative gains")
        state = self.prepare(
            position_control="mit" not in backend.capabilities,
            joints=names if backend.environment == "real" else None,
        )
        for name, target in zip(names, command[2], strict=True):
            state.check_target(name, target)
        axes = state.indices(names)
        if tau is not None:
            state.mode = None
        with self.session(standby=False):
            start = state.target[axes]
            state.command[:, axes] = command

            def interpolate(control):
                if dq is None and tau is None:
                    u = min(1, (control.active_elapsed + control.dt) / (duration * 0.8))
                    control.target[axes] = start + (command[2] - start) * u * u * (
                        3 - 2 * u
                    )

            self.loop(interpolate, duration=duration)
            if (
                self.stopped()
                or not backend.running
                or state.active_elapsed + 1e-9 < duration
            ):
                raise InterruptedError("Motion interrupted")
            return state.q[axes]

    def comp(self):
        return Compensation(self._connect())
