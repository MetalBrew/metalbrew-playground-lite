import math
from bisect import bisect_right

import numpy as np

from .camera import Camera
from .eef.wuji_hand2 import SIDES
from .geometry import Pose, rotation_error, rotation_vector, target_pose
from .jaw import CLOSED, jaw_width

JAW_SPEED = 3.0
POSITION_STEP = 0.008
ANGLE_STEP = 0.06


class PathTiming:
    """Time along the IK polyline, in units of one waypoint interval."""

    def __init__(
        self,
        path,
        distance,
        angle,
        speed,
        acceleration,
        angular_acceleration,
        dt,
        jaw,
        arc,
    ):
        self.n = n = len(path) - 1
        delta = abs(np.diff(path, axis=0))
        steps = np.max(delta, axis=1)
        self.peak_joint = int(delta.argmax() % path.shape[1])
        self.peak_step = float(steps.max())
        # On an arc the normal component v²/r also consumes TCP acceleration.
        if arc is not None and distance and angle:
            radius = distance / angle
            speed = min(speed, math.sqrt(acceleration * radius / math.sqrt(2)))
            acceleration = math.sqrt(acceleration**2 - (speed**2 / radius) ** 2)
        # Each segment gets its own joint speed limit. Neighbouring segments
        # share a boundary speed reachable from both directions (v² = u² + 2as).
        nominal = max(distance / speed, angle / 1.5, dt) / n
        self.limited = int(np.count_nonzero(steps / 1.5 > nominal))
        limit = 1 / np.maximum(steps / 1.5, nominal)
        a = n / max(distance / acceleration, angle / angular_acceleration, dt**2)
        v2 = np.minimum(np.r_[0, limit], np.r_[limit, 0]) ** 2
        for order in (v2, v2[::-1]):
            for i in range(n):
                order[i + 1] = min(order[i + 1], order[i] + 2 * a)
        v = np.sqrt(v2)
        # Within a segment accelerate, cruise if there is room, then brake.
        peak = np.minimum(limit, np.sqrt(a + (v2[:-1] + v2[1:]) / 2))
        up = np.maximum(0, (peak - v[:-1]) / a)
        down = np.maximum(0, (peak - v[1:]) / a)
        times = np.r_[0, np.cumsum(1 / peak + (up**2 + down**2) * a / (2 * peak))]
        duration = times[-1]
        if jaw is not None:
            duration = max(duration, abs(jaw[0] - jaw[1]) / JAW_SPEED)
        self.duration = math.ceil(duration / dt - 1e-10) * dt
        scale = self.duration / times[-1]
        self.times = (times * scale).tolist()
        self.v = (v / scale).tolist()
        self.up = (up * scale).tolist()
        self.down = (down * scale).tolist()
        self.peak = (peak / scale).tolist()
        self.a = a / scale**2

    def at(self, t):
        if t >= self.duration:
            return self.n
        i = min(bisect_right(self.times, t) - 1, self.n - 1)
        before, after = t - self.times[i], self.times[i + 1] - t
        if before < self.up[i]:
            return i + before * (self.v[i] + self.a * before / 2)
        if after < self.down[i]:
            return i + 1 - after * (self.v[i + 1] + self.a * after / 2)
        return i + self.peak[i] * before - self.a * self.up[i] ** 2 / 2


class Arm:
    def __init__(self, robot, index):
        self.robot, self.index = robot, index
        self.name = SIDES[index]
        self.camera = Camera(robot, self.name + "_wrist_camera")
        self.gripper = Gripper(robot, index)
        self.hand = Hand(robot, index)

    @property
    def elbow(self):
        return getattr(self.robot, f"{self.name}_elbow")

    @property
    def axes(self):
        return self.robot.backend.metadata["groups"][self.name + "_arm"]

    @property
    def chain(self):
        return self.robot.backend.metadata["groups"]["waist"] + self.axes

    def site(self, wrist):
        sites = self.robot.backend.metadata["sites"]
        name = self.name + ("_wrist" if wrist else "_tcp")
        if name not in sites:
            raise ValueError(f"No calibrated tool center for {self.name}")
        return sites[name]

    def kinematic_angles(self, q, *, required=True):
        """Only the waist and this arm contribute to this wrist in base coordinates."""
        if np.isfinite(q[self.chain]).all():
            return q
        if required:
            raise RuntimeError(f"Missing waist or {self.name} arm feedback")

    @property
    def tcp(self):
        return self.pose_at(self.robot.angles(side=self.name))

    def pose_at(self, q, wrist=False):
        backend = self.robot.backend
        p = backend.pose(self.site(wrist), q)
        origin, R = backend.base()
        return Pose.from_rotation(R.T @ (p[:3] - origin), R.T @ p[3:].reshape(3, 3))

    def wrist_transform(self, start, tcp):
        wrist = self.pose_at(start, wrist=True)
        rotation = tcp.rotation.T
        return rotation @ (wrist.position - tcp.position), rotation @ wrist.rotation

    def plan(
        self,
        start,
        initial,
        goal,
        speed,
        linear,
        *,
        arc=None,
        anchor_path=None,
        jaw=None,
        hands=None,
        other_goal=None,
        acceleration=0.8,
        angular_acceleration=15.0,
    ):
        if not all(
            0 < v < math.inf for v in (speed, acceleration, angular_acceleration)
        ):
            raise ValueError("Speed and acceleration must be positive and finite")
        delta = goal.position - initial.position
        rotation = initial.rotation
        rot = rotation_error(rotation, goal.rotation)
        distance = np.linalg.norm(delta)
        angle = np.linalg.norm(rot)
        if arc is not None:
            center, rot = arc
            distance = np.linalg.norm(np.cross(rot, initial.position - center))
            angle = np.linalg.norm(rot)
        if anchor_path is not None:
            palm_at, travel, span = anchor_path
            distance = max(distance, travel)
            angle = max(angle, span)
        robot = self.robot
        backend = robot.backend
        axes = robot.body_axes
        if not np.isfinite(start[axes]).all():
            raise RuntimeError("KeyIK requires waist and both arm positions")
        other = robot.left if self.index else robot.right
        offset, basis = self.wrist_transform(start, initial)
        if other_goal is not None:
            second = other.pose_at(start)
            shift, mount = other.wrist_transform(start, second)
            second_delta = other_goal.position - second.position
            second_rot = rotation_error(second.rotation, other_goal.rotation)
            distance = max(distance, np.linalg.norm(second_delta))
            angle = max(angle, np.linalg.norm(second_rot))
        radius = np.linalg.norm(offset)
        if other_goal is not None:
            radius = max(radius, np.linalg.norm(shift))
        travel = distance + angle * radius
        n = (
            max(1, math.ceil(max(travel / POSITION_STEP, angle / ANGLE_STEP)))
            if linear
            else 1
        )
        path = np.empty((n + 1, len(axes)))
        path[0] = start[axes]
        targets = np.empty((n, 2, 3, 4))
        if other_goal is None:
            fixed = other.pose_at(start, wrist=True)
            targets[:, 1 - self.index, :, :3] = fixed.rotation
            targets[:, 1 - self.index, :, 3] = fixed.position
        for segment, pair in enumerate(targets, 1):
            u = segment / n
            turn = rotation_vector(u * rot)
            orientation = turn @ rotation
            if anchor_path is not None:
                position = palm_at(u, orientation)
            elif arc is not None:
                position = center + turn @ (initial.position - center)
            else:
                position = initial.position + u * delta
            moving = pair[self.index]
            moving[:, :3] = orientation @ basis
            moving[:, 3] = position + orientation @ offset
            if other_goal is not None:
                r = rotation_vector(u * second_rot) @ second.rotation
                fixed = pair[1 - self.index]
                fixed[:, :3] = r @ mount
                fixed[:, 3] = second.position + u * second_delta + r @ shift
        path[1:] = robot.keyik_path(start, targets)
        dt = robot.control.dt if robot.active else 1 / robot.control_hz
        timing = PathTiming(
            path,
            distance,
            angle,
            speed,
            acceleration,
            angular_acceleration,
            dt,
            jaw,
            arc,
        )
        if backend.rua or backend.environment == "sim":
            backend.check_path(
                start,
                axes,
                path,
                frames=[hands] if hands else (),
                jaw=(self.index, jaw[0], JAW_SPEED, timing)
                if jaw is not None
                else None,
            )
        return path, timing

    def move(self, target, *, speed=0.15, acceleration=0.8, linear=True):
        axes = self.robot.body_axes
        with self.robot.control_session(axes=axes) as state:
            start = self.robot.angles(side=self.name)
            initial = self.pose_at(start)
            path, timing = self.plan(
                start,
                initial,
                target_pose(target, initial),
                speed,
                linear,
                acceleration=acceleration,
            )
            return self.follow(state, path, timing)

    def pick_place(self, pick, place, *, clearance=0.055):
        """Grip at base XYZ. Supply a place XYZ or locate it after lifting."""

        def point(value):
            xyz = np.asarray(value, float).reshape(3)
            if not np.isfinite(xyz).all():
                raise ValueError("Expected a finite TCP position")
            return xyz

        if not 0 < clearance < math.inf:
            raise ValueError("Expected positive clearance")
        pick = point(pick)
        locate = place if callable(place) else None
        if locate is None:
            place = point(place)
        z = (pick[2] if locate is not None else max(pick[2], place[2])) + clearance
        above_pick = [pick[0], pick[1], z]
        self.gripper.device()
        with self.robot.control_session(
            axes=self.robot.body_axes, gripper=True
        ) as state:
            self.gripper.open()
            self.move(above_pick)
            self.move(pick)
            closed = self.gripper.drive(CLOSED)
            self.move(above_pick)
            lifted = self.gripper.feedback()
            if locate is not None:
                place = point(locate())
                state.sample()
            above_place = [place[0], place[1], max(z, place[2] + clearance)]
            self.move(above_place)
            actual = self.move(place)
            placed = self.gripper.feedback()
            released = self.gripper.drive(0)
            self.move(above_place)
            return {
                "ok": True,
                "width_m": closed["width_m"],
                "stages": {
                    "closed": closed,
                    "lifted": lifted,
                    "placed": placed,
                    "released": released,
                },
                "at": actual.position.tolist() if actual is not None else None,
                "error_m": float(np.linalg.norm(actual.position - place))
                if actual is not None
                else None,
            }

    def follow(self, state, path, timing, jaw=None, hands=()):
        axes = self.robot.body_axes
        n = len(path) - 1
        delta = np.diff(path, axis=0)
        sample = np.empty_like(path[0])

        def command(control):
            elapsed = control.elapsed + control.dt
            if jaw is not None:
                self.gripper.command(*jaw, elapsed)
            t = timing.at(elapsed)
            for move in hands:
                move(t / n)
            k = min(int(t), n - 1)
            np.multiply(delta[k], t - k, out=sample)
            np.add(sample, path[k], out=sample)
            control.target[axes] = sample

        self.robot.execute(timing.duration, command, fast=True)
        q = self.kinematic_angles(state.q, required=False)
        return self.pose_at(q) if q is not None else None


class Hand:
    fingers = ("thumb", "index", "middle", "ring", "little")

    def __init__(self, robot, index):
        self.robot, self.index = robot, index
        self.side = SIDES[index]

    def device(self):
        backend = self.robot.connect()
        if backend.tool(self.side) != "wuji_hand2":
            raise ValueError(f"No Wuji Hand 2 on {self.side}")
        return backend

    @property
    def angles(self):
        q = self.device().device_state(self.index, "wuji_hand2")[0]
        return None if q is None else np.asarray(q).reshape(5, 4)

    def feedback(self):
        """Joint angles, effort, limits and fingertip positions in base metres, thumb first."""
        return self._feedback(self.robot.angles(required=False, side=self.side))

    def _feedback(self, joints):
        backend = self.device()
        q, effort, error = backend.transport.handFeedback(self.index).to_py()
        tips = None
        if joints is not None and q is not None:
            xyz = backend.transport.fingerTips(self.index, joints.tolist(), q).to_py()
            origin, rotation = backend.base()
            tips = (np.asarray(xyz).reshape(5, 3) - origin) @ rotation
        return {
            "angles": None if q is None else np.asarray(q).reshape(5, 4),
            "error": error or None,
            "effort": None if effort is None else np.asarray(effort).reshape(5, 4),
            "limits": np.asarray(backend.metadata["hand_limits"][self.index]).reshape(
                5, 4, 2
            ),
            "tips": tips,
        }

    def shape(self, pose):
        backend = self.device()
        if isinstance(pose, dict):
            values = []
            for finger, angles in pose.items():
                start = self.fingers.index(finger) * 4
                if np.isscalar(angles):
                    angles = (None, None, angles, angles)
                if len(angles) != 4:
                    raise ValueError("Expected four joints per finger")
                values.extend(
                    (start + i, q) for i, q in enumerate(angles) if q is not None
                )
        else:
            values = list(enumerate(np.asarray(pose, float).reshape(20)))
        if not values:
            raise ValueError("Supply a hand target")
        if backend.environment == "real":
            return values
        limits = backend.metadata["hand_limits"][self.index]
        for i, q in values:
            lo, hi = limits[i]
            if not lo <= q <= hi:
                raise ValueError(
                    f"{self.side} {self.fingers[i // 4]} joint {i % 4} outside [{lo}, {hi}]"
                )
        return values

    def interpolate(self, values):
        tool = self.robot.eef
        if tool.spec.type != "wuji_hand2" or self.index not in tool.control_sides:
            raise ValueError(f"No control of {self.side} hand")
        command = tool.command.reshape(2, 20)[self.index]
        start = command.copy()
        delta = np.zeros(20)
        for i, q in values:
            delta[i] = q - start[i]

        def apply(u):
            np.multiply(delta, u, out=command)
            command[:] += start

        return apply

    def bend(self, finger, angle, *, duration=0.8):
        """Set the last two joints of one finger and return its four angles."""
        angles = self.move({finger: angle}, duration=duration)
        return None if angles is None else angles[self.fingers.index(finger)]

    def move(self, angles, *, duration=0.8):
        """Move named fingers or a 5 × 4 pose and return measured angles in radians."""
        return self.robot.hands(duration=duration, **{self.side: angles})[self.side]


class Gripper:
    def __init__(self, robot, index):
        self.robot, self.index = robot, index

    def device(self):
        device = self.robot.connect()
        if device.tool(SIDES[self.index]) != "gripper":
            raise ValueError("A parallel gripper is required")
        return device

    def sample(self):
        return self.device().device_state(self.index, "gripper")

    @property
    def width(self):
        return self.feedback()["width_m"]

    @property
    def effort(self):
        return self.sample()[1][0]

    def feedback(self):
        """Measured opening in metres and drive effort."""
        angle, effort = self.sample()
        return {
            "width_m": jaw_width(angle[0]) if math.isfinite(angle[0]) else None,
            "effort": effort[0] if math.isfinite(effort[0]) else None,
        }

    def open(self):
        return self.drive(0)["width_m"]

    def close(self):
        return self.drive(CLOSED)["width_m"]

    def start_angle(self, goal):
        tool = self.robot.eef
        if tool.spec.type != "gripper":
            raise ValueError("This task is controlling a different end effector")
        if tool.command[self.index] == goal:
            return goal
        position = tool.position[self.index]
        if not math.isfinite(position):
            position = tool.command[self.index]
        if not math.isfinite(position):
            raise RuntimeError("No starting position or target for this gripper")
        return position

    def command(self, goal, start, elapsed):
        travel = min(abs(goal - start), elapsed * JAW_SPEED)
        self.robot.eef.command[self.index] = start + math.copysign(travel, goal - start)

    def drive(self, goal):
        self.device()
        with self.robot.control_session(gripper=True, tool_only=True) as state:
            start = self.start_angle(goal)
            if state.backend.rua:
                state.backend.check_path(state.q, frames=[{self.index: [(0, goal)]}])
            duration = max(state.dt, abs(goal - start) / JAW_SPEED)
            self.robot.execute(
                duration,
                lambda c: self.command(goal, start, c.elapsed + c.dt),
                fast=True,
            )
            return self.feedback()
