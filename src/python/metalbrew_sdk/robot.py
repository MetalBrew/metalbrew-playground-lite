import inspect
import json
import math
from contextlib import ExitStack, contextmanager
from functools import cached_property
from types import SimpleNamespace

import numpy as np
from metalbrew_sdk._messages import messages
from pyodide.ffi import jsnull

from ._arm import Arm, _target
from ._browser import BrowserBackend, require_sync, wait
from ._compensation import Compensation
from .camera import Camera
from .eef import EEF_SPECS, EndEffector
from .geometry import Pose
from .lift.lift import Lift

__all__ = ["Pose", "Robot", "real", "sim"]


def sim(model=None):
    """Allocate a matching SIM instance, adding one if needed."""
    return Robot(backend="sim", model=model)


def real(ip=None, *, model=None):
    """Select a paired device by address or ID."""
    return Robot(backend="real", ip=ip, model=model)


def _loop(robots, step, duration, torque_compensation=None):
    if duration is not None and (not math.isfinite(duration) or duration <= 0):
        raise ValueError("Duration must be finite and positive")
    controls = tuple(robot._control for robot in robots)
    if any(state.dt != controls[0].dt for state in controls):
        raise ValueError("Use the same control frequency")
    clock = controls[0]._backend
    try:
        with ExitStack() as resources:
            for robot, state in zip(robots, controls):
                robot._running = True
                robot._compensate = None
                if torque_compensation is not None and state.mode not in (None, "none"):
                    robot._compensate = resources.enter_context(
                        torque_compensation(state)
                    )
                state.index = 0
                if state.start_zero and state._control_body:
                    state.command[2:4].fill(0.0)
            started = None
            while all(
                robot._backend.running and not robot.stopped() for robot in robots
            ):
                for state in controls:
                    now = state._read()
                    if started is None:
                        started = now
                    state.elapsed = state.active_elapsed = now - started
                if duration is not None and controls[0].elapsed + 1e-9 >= duration:
                    break
                if step is not None:
                    result = step(*controls)
                    if inspect.iscoroutine(result):
                        result.close()
                        raise TypeError("step must be a synchronous function")
                    if result is False:
                        break
                if any(
                    robot.stopped() or not robot._backend.running for robot in robots
                ):
                    break
                for robot, state in zip(robots, controls):
                    robot._write(state, state.command)
                if not clock.running:
                    break
                clock.cycle()
                for state in controls:
                    state.index += 1
    finally:
        for robot in robots:
            robot._running = False
            robot._compensate = None


DEFAULT_MODE = "qd"


class RobotState:
    def __init__(
        self,
        robot,
        backend,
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
    def __init__(
        self,
        *,
        backend=None,
        ip=None,
        instance=None,
        model=None,
    ):
        if instance is not None and ip is not None:
            raise ValueError("Specify instance or ip")
        if ip is not None:
            if backend not in (None, "real"):
                raise ValueError("IP addresses require REAL")
            backend, instance = "real", ip
        self._backend = BrowserBackend(backend=backend, instance=instance, model=model)
        self.instance = self._backend.instance
        self.ip = ip
        if self._backend.environment == "real":
            self.ip = (self._backend.device_info().get("link") or {}).get(
                "address"
            ) or instance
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
            self._backend = BrowserBackend(backend="real", instance=ip, model=model)
            self.instance = self._backend.instance
            self.ip = ip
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
        backend = self._backend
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
        if key is not None:
            q, dq, torque = backend.transport.joint(key).to_py()
            return q, dq, None if torque is jsnull else torque
        if backend.environment == "real":
            names = backend.device_info()["joints"]
            rows = backend.device_snapshot()["joints"]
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

        return {joint: sample(i) for i, joint in enumerate(meta["joints"])}

    def _simulation(self):
        backend = self._connect()
        if backend.environment != "sim":
            raise NotImplementedError(
                "This operation currently requires the SIM backend"
            )
        return backend

    def _kinematics(self):
        backend = self._connect()
        if (
            backend.environment == "real"
            and backend.device_info()["model"] != backend.metadata["robot"]
        ):
            raise ValueError("Select the matching robot model before using kinematics")
        return backend

    def _angles(self):
        backend = self._kinematics()
        if self._active and self._control._control_body:
            q = self._control.q.copy()
        else:
            rows = self.read()
            q = np.array(
                [rows.get(name, (np.nan,))[0] for name in backend.metadata["joints"]]
            )
        if not np.isfinite(q).all():
            raise RuntimeError("Nonfinite joint feedback")
        return q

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

    def pose(self, *, left=None, right=None, solver="keyik", lift_height=None):
        """Solve for wrist angles without commanding either arm."""
        if left is None and right is None:
            raise ValueError("Supply a left or right wrist target")
        backend = self._kinematics()
        if solver not in ("keyik", "supersonic_lite"):
            raise ValueError(f"Unknown solver: {solver}")
        if lift_height is not None:
            lift = backend.metadata.get("lift")
            if (
                solver == "supersonic_lite"
                or not lift
                or not lift["range"][0] <= lift_height <= lift["range"][1]
            ):
                raise ValueError("Invalid lift height for this model or solver")
        rows = self.read()
        names = backend.metadata["joints"]
        angles = {name: rows[name][0] for name in names}
        q = np.array(list(angles.values()))
        goals = []
        for arm, goal in ((self.left, left), (self.right, right)):
            current = arm._pose(q, wrist=True)
            target = current if goal is None else _target(goal, current)
            if goal is not None and lift_height is not None:
                target = Pose(target.position - [0, 0, lift_height], target.quaternion)
            goals.append(target)
        result = self._solve_wrists(
            solver, angles, goals, [rows[name][1] for name in names]
        )
        wrist_names = [
            name
            for name in names
            if name not in ("waist_yaw_joint", "head_pitch_joint", "head_yaw_joint")
        ]
        solution = np.array(
            [result[name] if name in wrist_names else angles[name] for name in names]
        )
        if solver == "keyik":
            for arm, target, goal in zip(
                (self.left, self.right), (left, right), goals, strict=True
            ):
                if target is not None:
                    solution = arm._solve(solution, goal, wrist=True)
        return {
            name: float(solution[i])
            for i, name in enumerate(names)
            if name in wrist_names
        }

    def _solve_wrists(self, solver, angles, goals, velocity=None):
        payload = {"angles": angles}
        if solver == "keyik":
            payload["targets"] = [np.c_[p.rotation, p.position].tolist() for p in goals]
        else:
            payload["wrists"] = [np.r_[p.position, p.quaternion].tolist() for p in goals]
            payload["velocity"] = velocity
        return wait(
            self._kinematics().transport.solve,
            solver,
            json.dumps(payload, allow_nan=False),
        ).to_py()

    @contextmanager
    def motion(self):
        if self._active:
            raise RuntimeError("Robot is busy")
        with self._motion(gripper=True) as state:
            yield state

    @contextmanager
    def _motion(self, *, gripper=False, arm=None, tool_only=False):
        backend = self._kinematics()
        if self._running:
            raise RuntimeError("A control loop is already running")
        if self._active:
            yield self._control
            return
        real = backend.environment == "real"
        previous, prepared = self._eef, self._control
        try:
            if (gripper or not real) and "gripper" in backend.capabilities:
                if previous is None or previous.spec.type != "gripper":
                    self.eef.init("gripper")
            elif real:
                self._eef = None
            joints = None
            if real and arm is not None:
                joints = [backend.metadata["joints"][i] for i in arm._axes]
            self.prepare(body=not (real and tool_only), joints=joints)
            with self.session() as control:
                yield control
        finally:
            if real:
                self._eef, self._control = previous, prepared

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
        if not body and (backend.environment != "real" or self._eef is None):
            raise ValueError("Independent tool control requires a real end effector")
        if options.pop("backend", backend.environment) != backend.environment:
            raise ValueError(
                "SDK backend does not match the active Notebook environment"
            )
        if isinstance(robot, str):
            self._model(robot)
        elif robot is not None and robot.NAME != self.model.NAME:
            raise ValueError("Robot model does not match the current scene")
        address = options.pop("address", None)
        if address is not None and (
            backend.environment != "real" or address != self.ip
        ):
            raise ValueError("Use real(ip) to select a different paired robot")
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
    ):
        if self._active:
            raise RuntimeError("Robot is busy")
        control = self._control or self.prepare()
        backend = self._connect()
        self._shutdown = False
        if position_filter is not None and not control.simulation:
            raise ValueError("The REAL gateway owns position filtering")
        self._position_filter = position_filter
        if (
            not np.array_equal(control.comp.act_qadr, backend.metadata["qadr"])
            or control.comp._full_torque.size != backend.metadata["nv"]
        ):
            control.comp = self.comp()
            for key, (_, _, axes, values) in control._samples.items():
                control._samples[key] = (
                    control.comp.act_qadr[axes],
                    control.comp.act_dofs[axes],
                    axes,
                    values,
                )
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
                control._active_axes = np.array(
                    [name in control.online for name in control.names]
                )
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
            if self._eef is not None:
                self._eef.start()
            yield control
        finally:
            try:
                if self._eef is not None:
                    self._eef.close()
            finally:
                self._active = False
                self._observe = self._enabled = None
                control.feedback = None
                control.online = frozenset()
                self._position_filter = None
                backend.stop()

    def request_shutdown(self):
        self._shutdown = True
        if self._active:
            self._connect().stop(release=False)

    def stopped(self):
        return self._shutdown or (self._enabled is not None and not self._enabled())

    def run(self, step=None, *, duration=None, torque_compensation=None, **session):
        with self.session(**session):
            self.loop(step, duration=duration, torque_compensation=torque_compensation)

    def loop(self, step=None, *, duration=None, torque_compensation=None):
        if not self._active or self._running:
            raise RuntimeError(
                "Expected an active control session with no running loop"
            )
        _loop((self,), step, duration, torque_compensation)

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
        active = control._active_axes
        if self._position_filter is not None:
            qpos, qvel, _ = control.feedback
            self._position_filter(
                SimpleNamespace(qpos=qpos, qvel=qvel), command[2], active
            )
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
        if getattr(self, "_compensate", None):
            self._compensate(command, active)
            torque = command[4]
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
        with self.session():
            start = state.target[axes]
            delta = command[2] - start
            state.command[:, axes] = command

            def interpolate(control):
                if dq is None and tau is None:
                    u = min(1, (control.active_elapsed + control.dt) / (duration * 0.8))
                    control.target[axes] = start + delta * u * u * (3 - 2 * u)
                    if not control.position_control:
                        control.command[3, axes] = (
                            delta * 6 * u * (1 - u) / (duration * 0.8)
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
