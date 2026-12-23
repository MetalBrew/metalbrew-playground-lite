import itertools
import math
from contextlib import nullcontext

import numpy as np

from .camera import Camera
from .eef.wuji_hand2 import SIDES, WujiHand
from .geometry import Pose, rotation_error, rotation_vector

_CLOSED = 2.5290127834954
_JAW_SPEED = 3.0


def _jaw_width(drive):
    angle = min(_CLOSED, max(0, drive)) + 0.309662353589851
    rod = math.asin((0.012947250003 - 0.02752 * math.sin(angle)) / 0.037815)
    travel = 0.06375 - 0.02752 * math.cos(angle) - 0.037815 * math.cos(rod)
    return min(0.105, max(0.0, 0.105 - 2 * travel))


def _jaw_angle(width):
    if not math.isfinite(width) or not 0 <= width <= 0.105:
        raise ValueError("Jaw opening in metres, 0 to 0.105")
    lo, hi = 0.0, _CLOSED
    for _ in range(28):
        mid = (lo + hi) / 2
        if _jaw_width(mid) > width:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def _target(goal, current):
    if isinstance(goal, Pose):
        return goal
    values = np.asarray(goal, dtype=float)
    if values.shape == (3,):
        return Pose(values, current.quaternion)
    if values.shape == (7,):
        return Pose(values[:3], values[3:])
    raise ValueError("Expected Pose, xyz or xyz + wxyz")


def _motion_frames(path, distance, angle, dt, speed, jaw, acceleration=0.8, timeout=10):
    if not all(math.isfinite(v) and v > 0 for v in (speed, acceleration, timeout)):
        raise ValueError("Motion parameters must be positive and finite")
    travel = np.max(np.abs(np.diff(path, axis=0))) * (len(path) - 1)
    duration = max(
        _CLOSED / _JAW_SPEED + 0.12 if jaw is not None else 0.08,
        1.5 * distance / speed,
        math.sqrt(6 * distance / acceleration),
        angle,
        travel,
    )
    frames, budget = math.ceil(duration / dt), math.floor(timeout / dt)
    if frames > budget:
        raise TimeoutError(
            f"Motion exceeds timeout at the requested speed: {frames}/{budget} frames "
            f"({frames * dt:.2f}/{timeout:g} s, speed={speed:g} m/s, "
            f"distance={distance:.3f} m, angle={angle:.3f} rad, joint travel={travel:.3f})"
        )
    return frames, budget


class Arm:
    def __init__(self, robot, index):
        self._robot, self._index = robot, index
        self._name = ("left", "right")[index]
        self.camera = Camera(robot, self._name + "_wrist_camera")
        self.gripper = Gripper(robot, index)
        self.hand = Hand(robot, self._name)

    @property
    def elbow(self):
        return getattr(self._robot, f"{self._name}_elbow")

    @property
    def _axes(self):
        return self._robot._kinematics().metadata["groups"][self._name + "_arm"]

    def _site(self, wrist):
        sites = self._robot._kinematics().metadata["sites"]
        name = self._name + ("_wrist" if wrist else "_tcp")
        if name not in sites:
            raise ValueError(f"No calibrated tool center for {self._name}")
        return sites[name]

    @property
    def tcp(self):
        return self._pose(self._robot._angles())

    def _pose(self, q, wrist=False):
        backend = self._robot._kinematics()
        p = backend.pose(self._site(wrist), q)
        origin, R = backend.base()
        return Pose.from_rotation(R.T @ (p[:3] - origin), R.T @ p[3:].reshape(3, 3))

    def _key_ik(self, start, initial, goal):
        robot = self._robot
        names = robot._kinematics().metadata["joints"]
        wrists = [arm._pose(start, wrist=True) for arm in (robot.left, robot.right)]
        wrist = wrists[self._index]
        turn = goal.rotation @ initial.rotation.T
        wrists[self._index] = Pose.from_rotation(
            goal.position + turn @ (wrist.position - initial.position),
            turn @ wrist.rotation,
        )
        angles = dict(zip(names, start.tolist(), strict=True))
        result = robot._solve_wrists("keyik", angles, wrists)
        posture = np.array([result[names[i]] for i in self._axes])
        if not np.isfinite(posture).all():
            raise ValueError("Invalid KeyIK solution")
        return posture

    def _solve(self, start, goal, wrist=False, posture=None):
        backend = self._robot._kinematics()
        site = self._site(wrist)
        axes = self._axes
        origin, R = backend.base()
        target = _target(goal, self._pose(start, wrist))
        pos = origin + R @ target.position
        rot = R @ target.rotation
        lo, hi = (np.asarray(backend.metadata[key])[axes] for key in ("lower", "upper"))
        q = start.copy()
        for _ in range(60):
            frame = backend.pose(site, q)
            v = pos - frame[:3]
            w = rotation_error(frame[3:].reshape(3, 3), rot)
            if np.linalg.norm(v) < 0.00008 and np.linalg.norm(w) < 0.0006:
                return q
            J = backend.jacobian(site, q).reshape(6, -1)[:, axes]
            for _ in range(len(axes)):
                system = J @ J.T + 0.0001 * np.eye(6)
                step = J.T @ np.linalg.solve(system, np.r_[v, w])
                if posture is not None:
                    bias = posture - q[axes]
                    bias[~J.any(axis=0)] = 0
                    bias -= J.T @ np.linalg.solve(system, J @ bias)
                    length = np.linalg.norm(bias)
                    if length:
                        step += bias * min(1, np.linalg.norm(step) / length)
                locked = ((q[axes] <= lo + 1e-7) & (step < 0)) | (
                    (q[axes] >= hi - 1e-7) & (step > 0)
                )
                if not locked.any():
                    break
                J[:, locked] = 0
            posture = None
            next_q = np.clip(q[axes] + step / max(1, np.max(abs(step)) / 0.15), lo, hi)
            if np.max(abs(next_q - q[axes])) < 1e-8:
                break
            q[axes] = next_q
        raise ValueError(
            f"{self._name} IK did not converge within joint limits at {target.position.round(4)}"
        )

    def _path(self, start, goal, linear, arc=None, *, key_ik=False):
        initial = self._pose(start)
        delta = goal.position - initial.position
        rot = rotation_error(initial.rotation, goal.rotation)
        distance = np.linalg.norm(delta)
        angle = np.linalg.norm(rot)
        if arc is not None:
            center, rot = arc
            distance = np.linalg.norm(np.cross(rot, initial.position - center))
            angle = np.linalg.norm(rot)
        n = max(1, math.ceil(max(distance / 0.008, angle / 0.06))) if linear else 1
        if key_ik:
            home = start[self._axes]
            change = self._key_ik(start, initial, goal) - home
        path = [start]
        for u in np.linspace(0, 1, n + 1)[1:]:
            turn = rotation_vector(u * rot)
            position = (
                initial.position + u * delta
                if arc is None
                else center + turn @ (initial.position - center)
            )
            point = Pose.from_rotation(position, turn @ initial.rotation)
            posture = home + u * change if key_ik else None
            path.append(self._solve(path[-1], point, posture=posture))
        backend = self._robot._kinematics()
        for segment, (a, b) in enumerate(itertools.pairwise(path), 1):
            count = max(1, math.ceil(np.max(abs(b - a)) / 0.025))
            for i in range(1, count + 1):
                pair = backend.self_collision(a + (b - a) * (i / count))
                if pair:
                    raise ValueError(
                        f"Path would cause a self-collision: {pair} "
                        f"(segment {segment}/{n}, sample {i}/{count})"
                    )
        return np.array(path), distance, angle

    def move(
        self,
        target,
        *,
        speed=0.18,
        acceleration=0.8,
        linear=True,
        tolerance=0.001,
        timeout=10,
    ):
        return self._move(target, speed, acceleration, linear, tolerance, timeout)

    def _move(
        self,
        target,
        speed,
        acceleration=0.8,
        linear=True,
        tolerance=0.001,
        timeout=10,
        *,
        arc=None,
        jaw=None,
        monitor=None,
        settle=None,
        key_ik=False,
    ):
        if not all(
            math.isfinite(v) and v > 0
            for v in (speed, acceleration, tolerance, timeout)
        ):
            raise ValueError("Motion parameters must be positive and finite")
        backend = self._robot._kinematics()
        if jaw is not None and backend.tool(self._name) != "gripper":
            raise ValueError("No gripper available")
        with self._robot._motion(gripper=jaw is not None, arm=self) as state:
            start = self._robot._angles()
            goal = _target(target, self._pose(start))
            path, distance, angle = self._path(start, goal, linear, arc, key_ik=key_ik)
            frames, budget = _motion_frames(
                path, distance, angle, state.dt, speed, jaw, acceleration, timeout
            )
            axes = self._axes
            if jaw is not None:
                opening = self.gripper._start()

            def command(i):
                if jaw is not None:
                    self.gripper._command(jaw, opening, i * state.dt)
                u = min(i / frames, 1.0)
                t = (len(path) - 1) * u * u * (3 - 2 * u)
                k = min(int(t), len(path) - 2)
                state.target[axes] = path[k, axes] + (t - k) * (
                    path[k + 1, axes] - path[k, axes]
                )

            if not state.simulation:
                duration = frames * state.dt

                def follow(control):
                    command(control.active_elapsed / control.dt + 1)

                self._robot.loop(follow, duration=duration)
                if (
                    self._robot.stopped()
                    or not backend.running
                    or state.active_elapsed + 1e-9 < duration
                ):
                    raise InterruptedError("Motion interrupted")
                command(frames)
                self._robot._write(state, state.command)
                q = state.q
                return self._pose(q) if np.isfinite(q).all() else None

            interval = max(1, round(0.04 / state.dt))
            end = frames + round(settle / state.dt) if settle is not None else budget + 1
            trim = np.zeros(len(axes))
            for i in range(1, budget + 1):
                command(i)
                if i > frames:
                    residual = state.target[axes] - state.q[axes]
                    trim += 6 * state.dt * residual
                    np.clip(trim, -0.012, 0.012, out=trim)
                    state.target[axes] += trim
                self._robot._tick()
                sample = monitor and i % interval == 0
                if sample or i >= frames:
                    actual = self._pose(state.q)
                if sample:
                    monitor(actual)
                if i >= frames:
                    if i >= end:
                        return actual
                    if (
                        np.linalg.norm(goal.position - actual.position) <= tolerance
                        and np.linalg.norm(
                            rotation_error(actual.rotation, goal.rotation)
                        )
                        < 0.01
                    ):
                        return actual
            raise TimeoutError("Tool did not reach the requested pose")


class Hand:
    def __init__(self, robot, side):
        self._robot, self._side = robot, side

    @property
    def angles(self):
        self._robot._connect()
        return WujiHand(self._side, control=False, instance=self._robot.instance).get_status()

    def bend(self, finger, angle, *, duration=0.8):
        """Set the last two joints of one finger and return its four angles."""
        index = ("thumb", "index", "middle", "ring", "little").index(finger)
        target = self.angles
        target[index, 2:] = angle
        return self.move(target, duration=duration)[index]

    def move(self, angles, *, duration=0.8):
        """Send a 5 × 4 pose and return the measured finger angles in radians."""
        robot = self._robot
        if robot._running:
            raise RuntimeError("A control loop is already running")
        real = robot._connect().environment == "real"
        previous, prepared = robot._eef, robot._control
        try:
            if not robot._active:
                robot.eef.init("wuji_hand2", hands={self._side: {}} if real else None)
                robot.prepare(body=not real)
            with nullcontext() if robot._active else robot.session():
                hand = robot.eef.hand(self._side)
                hand.control_pos(angles)
                robot.loop(duration=duration)
                return hand.get_status()
        finally:
            if real:
                robot._eef, robot._control = previous, prepared


class Gripper:
    def __init__(self, robot, index):
        self._robot, self._index = robot, index

    def _device(self):
        device = self._robot._kinematics()
        if device.tool(SIDES[self._index]) != "gripper":
            raise ValueError("A parallel gripper is required")
        return device

    def _feedback(self):
        return self._device().device_state(self._index, "gripper")

    @property
    def width(self):
        return self.feedback()["width_m"]

    @property
    def effort(self):
        return self._feedback()[1][0]

    def feedback(self):
        """Measured opening and effort. Holding is unknown without a calibrated load estimate."""
        angle, effort = self._feedback()
        width = _jaw_width(angle[0]) if math.isfinite(angle[0]) else None
        holding = None
        if self._robot._connect().environment == "sim":
            holding = width > 0.001 and effort[0] > 0.1
        return {
            "width": width,
            "width_m": width,
            "effort": effort[0] if math.isfinite(effort[0]) else None,
            "holding": holding,
        }

    def open(self):
        return self._drive(0)["width_m"]

    def close(self):
        return self._drive(_CLOSED)["width_m"]

    def _start(self):
        tool = self._robot.eef
        position = tool.position[self._index]
        if not math.isfinite(position):
            position = tool.command[self._index]
        if not math.isfinite(position):
            raise RuntimeError("No starting position or target for this gripper")
        return position

    def _command(self, goal, start, elapsed):
        tool = self._robot.eef
        if tool.spec.type != "gripper":
            raise ValueError("This task is controlling a different end effector")
        tool.command[self._index] = min(
            goal, start + elapsed * _JAW_SPEED, tool.position[self._index] + 0.18
        )

    def _drive(self, goal):
        self._device()
        with self._robot._motion(gripper=True, tool_only=True) as state:
            start = self._start()
            duration = max(0.45, abs(goal - start) / _JAW_SPEED + 0.12)
            if not state.simulation:

                def follow(control):
                    self._command(goal, start, control.active_elapsed + control.dt)

                self._robot.loop(follow, duration=duration)
            else:
                for i in range(1, math.ceil(duration / state.dt) + 1):
                    self._command(goal, start, i * state.dt)
                    self._robot._tick()
            return self.feedback()
