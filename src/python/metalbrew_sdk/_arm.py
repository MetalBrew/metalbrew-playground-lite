import itertools
import math
from contextlib import nullcontext

import numpy as np

from .camera import Camera
from .eef.wuji_hand2 import WujiHand
from .geometry import Pose, rotation_error, rotation_vector


def _target(goal, current):
    if isinstance(goal, Pose):
        return goal
    values = np.asarray(goal, dtype=float)
    if values.shape == (3,):
        return Pose(values, current.quaternion)
    if values.shape == (7,):
        return Pose(values[:3], values[3:])
    raise ValueError("Expected Pose, xyz or xyz + wxyz")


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
        return self._robot._simulation().metadata["groups"][self._name + "_arm"]

    def _site(self, wrist):
        sites = self._robot._simulation().metadata["sites"]
        name = self._name + ("_wrist" if wrist else "_tcp")
        if name not in sites:
            raise ValueError(f"No calibrated tool center for {self._name}")
        return sites[name]

    @property
    def tcp(self):
        return self._pose(self._robot._angles())

    def _pose(self, q, wrist=False):
        backend = self._robot._simulation()
        p = backend.pose(self._site(wrist), q)
        origin, R = backend.base()
        return Pose.from_rotation(R.T @ (p[:3] - origin), R.T @ p[3:].reshape(3, 3))

    def _solve(self, start, goal, wrist=False):
        backend = self._robot._simulation()
        site = self._site(wrist)
        axes = self._axes
        origin, R = backend.base()
        target = _target(goal, self._pose(start, wrist))
        pos = origin + R @ target.position
        rot = R @ target.rotation
        lo, hi = (np.asarray(backend.metadata[key])[axes] for key in ("lower", "upper"))
        q = start.copy()
        # Damped least squares. Freeze saturated joints only for outward steps.
        for _ in range(60):
            frame = backend.pose(site, q)
            v = pos - frame[:3]
            w = rotation_error(frame[3:].reshape(3, 3), rot)
            if np.linalg.norm(v) < 0.00008 and np.linalg.norm(w) < 0.0006:
                return q
            J = backend.jacobian(site, q).reshape(6, -1)[:, axes]
            for _ in range(len(axes)):
                step = J.T @ np.linalg.solve(J @ J.T + 0.0001 * np.eye(6), np.r_[v, w])
                locked = ((q[axes] <= lo + 1e-7) & (step < 0)) | (
                    (q[axes] >= hi - 1e-7) & (step > 0)
                )
                if not locked.any():
                    break
                J[:, locked] = 0
            next_q = np.clip(q[axes] + step / max(1, np.max(abs(step)) / 0.15), lo, hi)
            if np.max(abs(next_q - q[axes])) < 1e-8:
                break
            q[axes] = next_q
        raise ValueError(
            f"{self._name} target unreachable within joint limits: {target.position.round(4)}"
        )

    def _path(self, start, goal, linear):
        initial = self._pose(start)
        delta = goal.position - initial.position
        rot = rotation_error(initial.rotation, goal.rotation)
        distance = np.linalg.norm(delta)
        angle = np.linalg.norm(rot)
        n = max(1, math.ceil(max(distance / 0.008, angle / 0.06))) if linear else 1
        path = [start]
        for u in np.linspace(0, 1, n + 1)[1:]:
            point = Pose.from_rotation(
                initial.position + u * delta,
                rotation_vector(u * rot) @ initial.rotation,
            )
            path.append(self._solve(path[-1], point))
        backend = self._robot._simulation()
        for a, b in itertools.pairwise(path):
            count = max(1, math.ceil(np.max(abs(b - a)) / 0.025))
            for i in range(1, count + 1):
                if backend.self_collision(a + (b - a) * (i / count)):
                    raise ValueError("Path would cause a self-collision")
        return np.array(path), distance, angle

    async def move(
        self,
        target,
        *,
        speed=0.18,
        acceleration=0.8,
        linear=True,
        tolerance=0.001,
        timeout=10,
    ):
        if not all(
            math.isfinite(v) and v > 0
            for v in (speed, acceleration, tolerance, timeout)
        ):
            raise ValueError("Motion parameters must be positive and finite")
        async with self._robot._motion() as state:
            start = state.q.copy()
            goal = _target(target, self._pose(start))
            path, distance, angle = self._path(start, goal, linear)
            # Cubic ease-in/out has peak speed 1.5 and peak acceleration 6.
            travel = np.max(np.abs(np.diff(path, axis=0))) * (len(path) - 1)
            duration = max(
                0.08,
                1.5 * distance / speed,
                math.sqrt(6 * distance / acceleration),
                angle,
                travel,
            )
            frames = math.ceil(duration / state.dt)
            budget = math.floor(timeout / state.dt)
            if frames > budget:
                raise TimeoutError("Motion exceeds timeout at the requested speed")
            axes = self._axes
            for i in range(1, budget + 1):
                u = min(i / frames, 1.0)
                t = (len(path) - 1) * u * u * (3 - 2 * u)
                k = min(int(t), len(path) - 2)
                state.target[axes] = path[k, axes] + (t - k) * (
                    path[k + 1, axes] - path[k, axes]
                )
                await self._robot._tick()
                if i >= frames:
                    actual = self._pose(state.q)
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
        return WujiHand(self._side, control=False).get_status()

    async def bend(self, finger, angle, *, duration=0.8):
        """Set the last two joints of one finger and return its four angles."""
        index = ("thumb", "index", "middle", "ring", "little").index(finger)
        target = self.angles
        target[index, 2:] = angle
        return (await self.move(target, duration=duration))[index]

    async def move(self, angles, *, duration=0.8):
        """Send a 5 × 4 pose and return the measured finger angles in radians."""
        robot = self._robot
        if robot._eef is None:
            robot.eef.init("wuji_hand2")
        hand = robot.eef.hand(self._side)
        if robot._running:
            raise RuntimeError("A control loop is already running")

        async with nullcontext() if robot._active else robot.session():
            hand.control_pos(angles)
            await robot.loop(duration=duration)
            return hand.get_status()


class Gripper:
    def __init__(self, robot, index):
        self._robot, self._index = robot, index

    def _feedback(self):
        device = self._robot._simulation()
        if device.metadata["end_effector"] != "gripper":
            raise ValueError("A parallel gripper is required")
        return device.device_state(self._index, "gripper")

    @property
    def width(self):
        return max(0, 0.0511 - 2 * 0.02433333 * self._feedback()[0][0])

    @property
    def effort(self):
        return self._feedback()[1][0]

    async def open(self):
        return await self._drive(0)

    async def close(self):
        return await self._drive(1.05)

    async def _drive(self, goal):
        start = self._feedback()[0][0]
        async with self._robot._motion() as state:
            tool = self._robot.eef
            for i in range(1, math.ceil(0.45 / state.dt) + 1):
                # Limit preload as soon as the fingers meet resistance.
                tool.command[self._index] = min(
                    goal, start + i * state.dt * 3, tool.position[self._index] + 0.18
                )
                await self._robot._tick()
            return self.width
