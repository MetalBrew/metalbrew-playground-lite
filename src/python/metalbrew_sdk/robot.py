import inspect
import json
import math
from contextlib import ExitStack, contextmanager
from functools import cached_property
from time import perf_counter
from types import SimpleNamespace

import numpy as np
from metalbrew_sdk.messages import messages
from pyodide.ffi import jsnull

from .arm import Arm, target_pose
from .browser import BrowserBackend, require_sync, wait
from .camera import Camera
from .eef import EEF_SPECS, SIDES, EndEffector
from .geometry import Pose
from .lift.lift import Lift

__all__ = ["Pose", "Robot", "real", "sim"]


def real_joints(backend):
    names = backend.device_info()["joints"]
    rows = backend.device_snapshot()["joints"]
    return {
        name: tuple(None if v is jsnull else v for v in row[:3])
        for name, row in zip(names, rows, strict=True)
        if row is not jsnull and row and row[0] is not jsnull and row[0] is not None
    }


def joint_vector(names, rows, column=0):
    return np.array(
        [
            row[column] if len(row := rows.get(name, ())) > column else np.nan
            for name in names
        ],
        dtype=float,
    )


def sim(model=None):
    """Allocate a matching SIM instance, adding one if needed."""
    return Robot(backend="sim", model=model)


def real(ip=None, *, model=None):
    """Select a paired device by address or ID."""
    return Robot(backend="real", ip=ip, model=model)


def loop(robots, step, duration, torque_compensation=None, *, fast=False, sample=True):
    if duration is not None and (not math.isfinite(duration) or duration <= 0):
        raise ValueError("Duration must be finite and positive")
    controls = tuple(robot.control for robot in robots)
    if any(state.dt != controls[0].dt for state in controls):
        raise ValueError("Use the same control frequency")
    clock = controls[0].backend
    try:
        with ExitStack() as resources:
            for robot, state in zip(robots, controls):
                robot.running = True
                robot.compensate = None
                if torque_compensation is not None and state.mode not in (None, "none"):
                    robot.compensate = resources.enter_context(
                        torque_compensation(state)
                    )
                state.index = 0
                state.previous_time = None
                if state.start_zero and state.control_body:
                    state.command[2:4].fill(0.0)
            started = None
            while all(
                robot.backend.running and not robot.stopped() for robot in robots
            ):
                for robot, state in zip(robots, controls):
                    if sample:
                        now = state.sample()
                        if robot.tool is not None:
                            robot.tool.poll()
                    else:
                        now = perf_counter()
                    if started is None:
                        started = now
                    state.elapsed = now - started
                if duration is not None and controls[0].elapsed + 1e-9 >= duration:
                    break
                if step is not None:
                    result = step(*controls)
                    if inspect.iscoroutine(result):
                        result.close()
                        raise TypeError("step must be a synchronous function")
                    if result is False:
                        break
                if step is not None and any(robot.stopped() for robot in robots):
                    break
                for robot, state in zip(robots, controls):
                    robot.apply(state)
                if not clock.running:
                    break
                clock.cycle(fast)
                for state in controls:
                    state.index += 1
    finally:
        for robot in robots:
            robot.running = False
            robot.compensate = None


class Compensation:
    def __init__(self, backend):
        self.backend = backend
        meta = backend.metadata
        self.act_names = tuple(meta["joints"])
        self.act_qadr = np.asarray(meta["qadr"])
        self.act_dofs = np.asarray(meta["dofs"])
        self.control_torque = np.zeros(len(self.act_names))
        self.full_torque = np.zeros(meta["nv"])

    def reset(self):
        self.control_torque.fill(0)
        self.full_torque.fill(0)

    def tau(self, qpos=None, qvel=None, mode=None, out=None, *, command=None):
        if mode is None:
            mode = self.backend.default_mode
        torque = self.full_torque if out is None else out
        if mode == "none":
            torque.fill(0)
            return torque
        if mode not in ("q", "qd"):
            raise ValueError(f"Unknown analytic compensation mode: {mode}")
        result = self.backend.bias(qpos, qvel, mode, command)
        np.copyto(torque, result if out is None else result[self.act_dofs])
        return torque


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
        self.backend = backend
        self.names = tuple(backend.metadata["joints"])
        self.joint_index = {name: index for index, name in enumerate(self.names)}
        self.groups = {
            name: np.asarray(indices, dtype=np.intp)
            for name, indices in backend.metadata["groups"].items()
            if len(indices)
        }
        self.comp = comp
        self.samples = {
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
        self.previous = np.empty_like(self.target)
        self.velocity = np.zeros_like(self.target)
        self.previous_time = None
        self.robot = robot
        self.mode = mode
        self.dt = dt
        self.position_control = position_control
        self.start_zero = start_zero
        self.lower = np.asarray(backend.metadata["lower"])
        self.upper = np.asarray(backend.metadata["upper"])
        self.feedback: tuple[np.ndarray, np.ndarray, np.ndarray | None] | None = None
        self.source = source
        self.online = frozenset()
        self.control_body = body
        self.requested_joints = joints
        self.simulation = backend.environment == "sim"
        self.passive = (
            self.indices(name for name in self.names if name not in joints)
            if joints is not None
            else None
        )
        self.applied = self.command.copy()
        self.elapsed = 0.0
        self.index = 0

    def indices(self, names):
        return np.fromiter((self.joint_index[name] for name in names), dtype=np.intp)

    def read(self, group=None):
        if self.feedback is None:
            raise RuntimeError("Joint feedback is available during an active session")
        self.backend.check()
        qpos, qvel, torque = self.feedback
        if group in self.joint_index:
            i = self.joint_index[group]
            return (
                qpos[self.comp.act_qadr[i]],
                qvel[self.comp.act_dofs[i]],
                None if torque is None else torque[i],
            )
        qadr, dofs, indices, result = self.samples[group]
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
        self.backend.check()
        result = self.samples[None][3][0]
        if self.feedback is not None:
            np.take(self.feedback[0], self.comp.act_qadr, out=result)
        elif self.simulation:
            np.take(self.backend.read()["qpos"], self.comp.act_qadr, out=result)
        else:
            result[:] = joint_vector(self.names, real_joints(self.backend))
        return result

    def hold(self):
        if self.feedback is None:
            raise RuntimeError("Joint feedback is available during an active session")
        self.backend.check()
        np.take(self.feedback[0], self.comp.act_qadr, out=self.target)

    def check_target(self, name, angle):
        """Validate a joint target in radians without changing the command."""
        i = self.joint_index[name]
        if not math.isfinite(angle):
            raise ValueError(f"Nonfinite target: {name}")
        if self.simulation and not self.lower[i] <= angle <= self.upper[i]:
            raise ValueError(f"Target outside joint limits: {name}")

    def sample(self):
        values = self.backend.read()
        if self.control_body:
            self.feedback = values["qpos"], values["qvel"], values["torque"]
        return values["time"]

    def command_velocity(self, position):
        if self.previous_time is None or self.elapsed <= self.previous_time:
            self.velocity.fill(0)
        else:
            dt = self.elapsed - self.previous_time
            alpha = -math.expm1(-math.tau * 10 * dt)
            np.subtract(position, self.previous, out=self.previous)
            self.previous *= alpha / dt
            self.velocity *= 1 - alpha
            self.velocity += self.previous
        self.previous_time = self.elapsed
        self.previous[:] = position
        return self.velocity


class Joint:
    def __init__(self, robot, name):
        self.robot, self.name = robot, name

    @property
    def angle(self):
        return float(self.robot.read(self.name)[0])

    @property
    def target(self):
        """Commanded angle in radians during a control session."""
        state = self.state()
        return float(state.target[state.joint_index[self.name]])

    @target.setter
    def target(self, angle):
        state = self.state()
        state.check_target(self.name, angle)
        state.target[state.joint_index[self.name]] = angle

    def state(self):
        if not self.robot.active:
            raise RuntimeError("Joint targets require an active robot session")
        state = self.robot.control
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
        self.robot = robot

    def init(self, name, *, hands=None):
        robot = self.robot
        if robot.active:
            raise RuntimeError("Configure the end effector before opening a session")
        if name not in EEF_SPECS:
            raise ValueError(f"Unknown tool: {name}")
        robot.tool = EndEffector(
            robot.connect(), EEF_SPECS[name], robot=robot.model, hands=hands
        )
        return robot.tool

    def __getattr__(self, name):
        if self.robot.tool is None:
            raise RuntimeError("Call robot.eef.init() first")
        return getattr(self.robot.tool, name)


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
        self.backend = BrowserBackend(backend=backend, instance=instance, model=model)
        self.instance = self.backend.instance
        self.ip = ip
        if self.backend.environment == "real":
            self.ip = (self.backend.device_info().get("link") or {}).get(
                "address"
            ) or instance
        self.control_hz = 100.0
        self.default_mode = self.backend.default_mode
        self.active = self.running = self.shutdown = False
        self.observe = self.enabled = self.compensate = None
        self.control = self.tool = None
        self.joints = {}
        self.eef = Tool(self)
        self.left, self.right = Arm(self, 0), Arm(self, 1)
        self.head = Camera(self, "head_left_camera")

    @cached_property
    def lift(self):
        return Lift(self)

    def init(self, model=None, ip=None):
        if self.active:
            raise RuntimeError("Robot is busy")
        if ip is not None:
            self.backend = BrowserBackend(backend="real", instance=ip, model=model)
            self.instance = self.backend.instance
            self.ip = ip
            self.default_mode = self.backend.default_mode
        self.model = self.model_info(model)
        self.__dict__.pop("lift", None)
        self.control = self.tool = None
        self.joints.clear()

    @cached_property
    def model(self):
        return self.model_info()

    def __getattr__(self, name):
        if not name.startswith("_"):
            joint = name.removesuffix("_joint") + "_joint"
            if joint in self.model.JOINT_KPKD:
                if joint not in self.joints:
                    self.joints[joint] = Joint(self, joint)
                return self.joints[joint]
        raise AttributeError(name)

    def read(self, name=None):
        backend = self.backend
        key = None if name is None else name.removesuffix("_joint") + "_joint"
        if self.active and self.control.control_body:
            state = self.control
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
            return real_joints(backend)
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

    def simulation(self):
        backend = self.connect()
        if backend.environment != "sim":
            raise NotImplementedError(
                "This operation currently requires the SIM backend"
            )
        return backend

    def angles(self, *, required=True, side=None):
        backend = self.connect()
        if self.active and self.control.control_body:
            q = self.control.q.copy()
        else:
            q = joint_vector(backend.metadata["joints"], self.read())
        if side is not None:
            return getattr(self, side).kinematic_angles(q, required=required)
        if np.isfinite(q).all():
            return q
        if required:
            raise RuntimeError("Nonfinite joint feedback")

    def fk(self, side, joints=None):
        """Wrist pose in the robot base frame, with optional angle overrides."""
        if side not in ("left", "right"):
            raise ValueError("Expected left or right")
        q = self.angles(side=side)
        if joints is not None:
            names = self.connect().metadata["joints"]
            for name, value in joints.items():
                if not np.isfinite(value):
                    raise ValueError("Expected finite angles")
                q[names.index(name.removesuffix("_joint") + "_joint")] = value
        return getattr(self, side).pose_at(q, wrist=True)

    def pose(self, *, left=None, right=None, solver="keyik", lift_height=None):
        """Solve for wrist angles without commanding either arm."""
        if left is None and right is None:
            raise ValueError("Supply a left or right wrist target")
        backend = self.connect()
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
        q = joint_vector(names, rows)
        arms = ((self.left, left), (self.right, right))
        for arm, goal in arms:
            if goal is not None:
                arm.kinematic_angles(q)
        if solver == "keyik" and not np.isfinite(q[self.body_axes]).all():
            raise RuntimeError("KeyIK requires waist and both arm positions")
        goals = []
        for arm, goal in arms:
            current = arm.pose_at(q, wrist=True)
            target = current if goal is None else target_pose(goal, current)
            if goal is not None and lift_height is not None:
                target = Pose(target.position - [0, 0, lift_height], target.quaternion)
            goals.append(target)
        if solver == "keyik":
            targets = [np.c_[p.rotation, p.position].tolist() for p in goals]
            angles = self.keyik_path(q, [targets])[0]
            return dict(zip(self.body_names, angles.tolist(), strict=True))
        velocity = joint_vector(names, rows, 1)
        if not np.isfinite([q, velocity]).all():
            raise RuntimeError(
                "SuperSonicLite requires full joint positions and velocities"
            )
        payload = {
            "angles": dict(zip(names, q.tolist(), strict=True)),
            "wrists": [np.r_[p.position, p.quaternion].tolist() for p in goals],
            "velocity": velocity.tolist(),
        }
        result = wait(
            backend.transport.solve, solver, json.dumps(payload, allow_nan=False)
        ).to_py()
        return {
            name: result[name] for name in self.body_names if name != "waist_yaw_joint"
        }

    @property
    def body_axes(self):
        groups = self.backend.metadata["groups"]
        return groups["waist"] + groups["left_arm"] + groups["right_arm"]

    @property
    def body_names(self):
        names = self.backend.metadata["joints"]
        return [names[i] for i in self.body_axes]

    def keyik_path(self, start, targets):
        names = self.body_names
        payload = {
            "angles": dict(zip(names, start[self.body_axes].tolist(), strict=True)),
            "targets": targets,
        }
        result = wait(
            self.backend.transport.solve, "keyik", json.dumps(payload, allow_nan=False)
        ).to_py()
        return np.asarray(result["frames"])[
            :, [result["joints"].index(name) for name in names]
        ]

    def motion(self):
        backend = self.connect()
        hands = [
            i for i, side in enumerate(SIDES) if backend.tool(side) == "wuji_hand2"
        ]
        return self.control_session(
            gripper=True, hands=hands if "gripper" not in backend.capabilities else None
        )

    @contextmanager
    def control_session(self, *, gripper=False, axes=None, tool_only=False, hands=None):
        backend = self.connect()
        if self.running:
            raise RuntimeError("A control loop is already running")
        if self.active:
            yield self.control
            return
        real = backend.environment == "real"
        previous, prepared = self.tool, self.control
        try:
            if hands:
                self.eef.init("wuji_hand2", hands={SIDES[i]: {} for i in hands})
            elif (gripper or not real) and "gripper" in backend.capabilities:
                if previous is None or previous.spec.type != "gripper":
                    self.eef.init("gripper")
            elif real or backend.rua:
                self.tool = None
            joints = None
            if real and axes is not None:
                joints = [backend.metadata["joints"][i] for i in axes]
            self.prepare(body=not (real and tool_only), joints=joints)
            with self.session() as control:
                yield control
        finally:
            if real:
                self.tool, self.control = previous, prepared

    def execute(self, duration, step=None, *, fast=False):
        state = self.control
        sample = (
            state.simulation
            or state.source == "feedback"
            or self.observe is not None
            or self.position_filter is not None
        )
        loop((self,), step, duration, fast=fast, sample=sample)
        if (
            self.stopped()
            or not self.backend.running
            or state.elapsed + 1e-9 < duration
        ):
            raise InterruptedError("Motion interrupted")
        if step and not state.simulation:
            step(state)
            state.previous_time = None
            self.apply(state)
        if not sample:
            state.sample()
            if self.tool is not None:
                self.tool.poll()

    def hands(self, *, left=None, right=None, duration=0.8, frames=None):
        """Move one or both hands, optionally through timed frames, in one session."""
        if frames is None:
            frames = [{"left": left, "right": right}]
        elif left is not None or right is not None:
            raise ValueError("Use either hand targets or frames")
        hands = (self.left.hand, self.right.hand)
        plan, sides = [], set()
        for frame in frames:
            seconds = frame.get("duration", duration)
            if not 0 < seconds < math.inf or frame.keys() - {
                "left",
                "right",
                "duration",
            }:
                raise ValueError(
                    "Expected left or right targets with a positive duration"
                )
            targets = {
                h: h.shape(frame[h.side])
                for h in hands
                if frame.get(h.side) is not None
            }
            if not targets:
                raise ValueError("Supply a hand target in each frame")
            plan.append((seconds, targets))
            sides.update(h.index for h in targets)
        if not plan:
            raise ValueError("Supply hand frames")
        with self.control_session(hands=sides, tool_only=True) as state:
            if state.backend.rua:
                state.backend.check_path(
                    state.q,
                    frames=[
                        {hand.index: values for hand, values in targets.items()}
                        for _, targets in plan
                    ],
                )
            for seconds, targets in plan:
                moves = [hand.interpolate(values) for hand, values in targets.items()]

                def step(state, moves=moves, seconds=seconds):
                    u = min(1.0, (state.elapsed + state.dt) / seconds)
                    u = u * u * (3 - 2 * u)
                    for apply in moves:
                        apply(u)

                self.execute(seconds, step, fast=True)
            return {h.side: h.angles for h in hands if h.index in sides}

    def connect(self):
        self.backend.check()
        return self.backend

    def model_info(self, name=None):
        backend = self.connect()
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
        backend = self.connect()
        if backend.environment == "real":
            return tuple(backend.device_info()["registered_joints"])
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
        if self.active:
            raise RuntimeError("Cannot prepare during a control session")
        if args is not None:
            options = vars(args) | options
            body = options.pop("body", body)
            joints = options.pop("joints", joints)
        backend = self.connect()
        names = backend.metadata["joints"]
        if body and joints is None and backend.environment == "real":
            joints = self.available_joints()
        if joints is not None:
            joints = (joints,) if isinstance(joints, str) else tuple(joints)
            if not body or not joints or len(set(joints)) != len(joints):
                raise ValueError(messages["selection"])
            if missing := set(joints).difference(names):
                raise ValueError(messages["unknown"].format(", ".join(sorted(missing))))
        if not body and (backend.environment != "real" or self.tool is None):
            raise ValueError("Independent tool control requires a real end effector")
        if options.pop("backend", backend.environment) != backend.environment:
            raise ValueError(
                "SDK backend does not match the active Notebook environment"
            )
        if isinstance(robot, str):
            self.model_info(robot)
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
            self.model_info(name)
        mode = options.pop("mode", self.default_mode)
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
        self.control = control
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
        if self.active:
            raise RuntimeError("Robot is busy")
        control = self.control or self.prepare()
        backend = self.connect()
        self.shutdown = False
        self.position_filter = position_filter
        if (
            not np.array_equal(control.comp.act_qadr, backend.metadata["qadr"])
            or control.comp.full_torque.size != backend.metadata["nv"]
        ):
            control.comp = self.comp()
            for key, (_, _, axes, values) in control.samples.items():
                control.samples[key] = (
                    control.comp.act_qadr[axes],
                    control.comp.act_dofs[axes],
                    axes,
                    values,
                )
        body = control.control_body
        require_sync()
        if before_enable is not None:
            before_enable()
        backend.start(
            control.dt,
            control.position_control,
            None if self.tool is None else self.tool.spec.type,
            None if self.tool is None else self.tool.options,
            body=body,
            joints=control.requested_joints,
        )
        self.active = True
        self.observe, self.enabled = observe, running
        try:
            control.sample()
            if body:
                control.online = frozenset(control.requested_joints or control.names)
                control.active_axes = np.array(
                    [name in control.online for name in control.names]
                )
            if initialize is not None:
                initialize(control)
            if body:
                if control.start_zero:
                    control.target.fill(0.0)
                elif initialize is None:
                    control.hold()
                control.applied[:2] = control.command[:2]
                control.applied[2] = control.feedback[0][control.comp.act_qadr]
                control.applied[3:] = 0
                control.comp.reset()
            if self.tool is not None:
                self.tool.start()
            yield control
        finally:
            try:
                if self.tool is not None:
                    self.tool.close()
            finally:
                self.active = False
                self.observe = self.enabled = None
                control.feedback = None
                control.online = frozenset()
                self.position_filter = None
                backend.stop()

    def request_shutdown(self):
        self.shutdown = True
        if self.active:
            self.connect().stop(release=False)

    def stopped(self):
        return self.shutdown or (self.enabled is not None and not self.enabled())

    def run(self, step=None, *, duration=None, torque_compensation=None, **session):
        with self.session(**session):
            self.loop(step, duration=duration, torque_compensation=torque_compensation)

    def loop(self, step=None, *, duration=None, torque_compensation=None):
        if not self.active or self.running:
            raise RuntimeError(
                "Expected an active control session with no running loop"
            )
        loop((self,), step, duration, torque_compensation)

    def apply(self, control):
        if not control.backend.running:
            return
        if self.tool is not None:
            self.tool.update()
        if not control.control_body:
            control.backend.transport.sendTools()
            return
        command = control.applied
        command[:] = control.command
        passive = control.passive
        if passive is not None:
            command[:, passive] = 0
            command[2, passive] = np.nan_to_num(control.q[passive])
        if not np.isfinite(command).all() or (command[:2] < 0).any():
            raise ValueError("MIT targets must be finite and gains nonnegative")
        if control.position_control:
            np.clip(command[2], control.lower, control.upper, out=command[2])
        active = control.active_axes
        if self.position_filter is not None:
            qpos, qvel, _ = control.feedback
            self.position_filter(
                SimpleNamespace(qpos=qpos, qvel=qvel), command[2], active
            )
        if control.mode is not None:
            compensation = control.comp
            desired = command if control.source == "command" else None
            if (
                desired is not None
                and control.position_control
                and control.mode == "qd"
            ):
                command[3] = control.command_velocity(command[2])
            command[4] = compensation.tau(
                mode=control.mode, command=desired, out=compensation.control_torque
            )
        if self.compensate is not None:
            self.compensate(command, active)
        if passive is not None:
            command[4, passive] = 0
        if control.position_control:
            command[3].fill(0)
        if not np.isfinite(command[4]).all():
            raise ValueError("Nonfinite MIT torque")
        control.backend.control_mit(*command)
        if self.observe is not None:
            self.observe(control.feedback, command, command[4])

    def home(self, *, duration=1.0):
        """Move body joints to the scene's starting pose without resetting props."""
        meta = self.simulation().metadata
        targets = dict(zip(meta["joints"], meta["home"], strict=True))
        return self.write(duration=duration, **targets)

    def write(self, *, kp=None, kd=None, dq=None, tau=None, duration=1.0, **joints):
        if not joints or not math.isfinite(duration) or duration <= 0:
            raise ValueError("Supply joint targets and a finite positive duration")
        backend = self.connect()
        names = [n.removesuffix("_joint") + "_joint" for n in joints]
        if len(set(names)) != len(names):
            raise ValueError("Duplicate joint")
        command = np.zeros((5, len(names)))
        gains = self.model.JOINT_KPKD
        command[:2] = np.array([gains[name] for name in names]).T
        command[2] = tuple(joints.values())
        for i, v in ((0, kp), (1, kd), (3, dq), (4, tau)):
            if v is not None:
                command[i] = v
        if not np.isfinite(command).all() or (command[:2] < 0).any():
            raise ValueError("Expected finite targets and nonnegative gains")
        if backend.environment == "real" and command[4].any():
            raise ValueError("REAL does not support direct torque injection")
        state = self.prepare(
            position_control=dq is None and tau is None,
            joints=names if backend.environment == "real" else None,
        )
        for name, target in zip(names, command[2], strict=True):
            state.check_target(name, target)
        axes = state.indices(names)
        if tau is not None:
            state.mode = None
        with self.session():
            start = state.target[axes]
            if backend.rua:
                backend.check_path(state.q, axes, [start, command[2]])
            delta = command[2] - start
            state.command[:, axes] = command

            def interpolate(control):
                if dq is None and tau is None:
                    u = min(1, (control.elapsed + control.dt) / duration)
                    control.target[axes] = start + delta * u * u * (3 - 2 * u)

            self.execute(duration, interpolate)
            return state.q[axes]

    def comp(self):
        return Compensation(self.connect())
