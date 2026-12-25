import math

import numpy as np

from .camera import Camera
from .eef.wuji_hand2 import SIDES
from .geometry import Pose, rotation_error, rotation_vector

CLOSED = 2.5290127834954
JAW_SPEED = 3.0
POSITION_STEP = 0.008
ANGLE_STEP = 0.06
DAMPING = 0.0001 * np.eye(6)


def jaw_width(drive):
    angle = min(CLOSED, max(0, drive)) + 0.309662353589851
    rod = math.asin((0.012947250003 - 0.02752 * math.sin(angle)) / 0.037815)
    travel = 0.06375 - 0.02752 * math.cos(angle) - 0.037815 * math.cos(rod)
    return min(0.105, max(0.0, 0.105 - 2 * travel))


def jaw_angle(width):
    if not math.isfinite(width) or not 0 <= width <= 0.105:
        raise ValueError("Jaw opening in metres, 0 to 0.105")
    lo, hi = 0.0, CLOSED
    for _ in range(28):
        mid = (lo + hi) / 2
        if jaw_width(mid) > width:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def target_pose(goal, current):
    if isinstance(goal, Pose):
        return goal
    values = np.asarray(goal, dtype=float)
    if values.shape == (3,):
        return Pose(values, current.quaternion)
    if values.shape == (7,):
        return Pose(values[:3], values[3:])
    raise ValueError("Expected Pose, xyz or xyz + wxyz")


class IKError(ValueError):
    def __init__(self, side, position, v, w, segment, segments):
        self.segment, self.segments = segment, segments
        self.error_m = float(np.linalg.norm(v))
        self.err_deg = math.degrees(np.linalg.norm(w))
        super().__init__(
            f"{side} IK step {segment}/{segments} did not converge at {position.round(4)} "
            f"({self.error_m * 1000:.1f} mm, {self.err_deg:.2f} deg)"
        )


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

    def ik_frame(self, axes):
        backend = self.robot.backend
        lo, hi = (np.asarray(backend.metadata[key])[axes] for key in ("lower", "upper"))
        return self.site(False), axes, lo, hi, *backend.base()

    def solve(self, start, position, rotation, frame, segment, segments):
        backend = self.robot.backend
        site, axes, lo, hi, origin, R = frame
        pos = origin + R @ position
        rot = R @ rotation
        q = start.copy()
        for iteration in range(61):
            frame = backend.pose(site, q, jacobian=True)
            v = pos - frame[:3]
            w = rotation_error(frame[3:12].reshape(3, 3), rot)
            error = max(
                np.linalg.norm(v) / POSITION_STEP, np.linalg.norm(w) / ANGLE_STEP
            )
            if error < 0.01:
                return q
            if iteration == 60:
                break
            J = frame[12:].reshape(6, -1)[:, axes]
            residual = np.r_[v, w]
            for _ in range(len(axes)):
                system = J @ J.T + DAMPING
                step = J.T @ np.linalg.solve(system, residual)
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
        if error <= 1:
            return q
        raise IKError(self.name, position, v, w, segment, segments)

    def plan(
        self,
        start,
        initial,
        goal,
        speed,
        linear,
        axes,
        *,
        arc=None,
        anchor_path=None,
        jaw=None,
        keyik=False,
        other_goal=None,
        acceleration=0.8,
    ):
        if not (0 < speed < math.inf and 0 < acceleration < math.inf):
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
        if keyik:
            if not np.isfinite(start[axes]).all():
                raise RuntimeError("KeyIK requires waist and both arm positions")
            other = robot.left if self.index else robot.right
            offset, basis = self.wrist_transform(start, initial)
            fixed = other.pose_at(start, wrist=True)
            fixed = np.c_[fixed.rotation, fixed.position].tolist()
            if other_goal is not None:
                second = other.pose_at(start)
                shift, mount = other.wrist_transform(start, second)
                second_delta = other_goal.position - second.position
                second_rot = rotation_error(second.rotation, other_goal.rotation)
                distance = max(distance, np.linalg.norm(second_delta))
                angle = max(angle, np.linalg.norm(second_rot))
            targets = []
        else:
            frame = self.ik_frame(axes)
        n = (
            max(1, math.ceil(max(distance / POSITION_STEP, angle / ANGLE_STEP)))
            if linear
            else 1
        )
        path = np.empty((n + 1, len(axes)))
        path[0] = start[axes]
        a = start
        for segment in range(1, n + 1):
            u = segment / n
            turn = rotation_vector(u * rot)
            orientation = turn @ rotation
            if anchor_path is not None:
                position = palm_at(u, orientation)
            elif arc is not None:
                position = center + turn @ (initial.position - center)
            else:
                position = initial.position + u * delta
            if keyik:
                moving = np.c_[
                    orientation @ basis, position + orientation @ offset
                ].tolist()
                if other_goal is not None:
                    r = rotation_vector(u * second_rot) @ second.rotation
                    fixed = np.c_[
                        r @ mount, second.position + u * second_delta + r @ shift
                    ].tolist()
                targets.append([fixed, moving] if self.index else [moving, fixed])
            else:
                a = self.solve(a, position, orientation, frame, segment, n)
                path[segment] = a[axes]
        if keyik:
            path[1:] = robot.keyik_path(start, targets)
        max_step = np.max(abs(np.diff(path, axis=0)))
        if backend.environment == "sim" and not backend.rua:
            backend.check_path(start, axes, path)
        duration = max(
            1.5 * distance / speed,
            math.sqrt(6 * distance / acceleration),
            angle,
            max_step * n,
        )
        if jaw is not None:
            target, opening = jaw
            duration = max(duration, abs(target - opening) / JAW_SPEED)
        dt = robot.control.dt if robot.active else 1 / robot.control_hz
        return path, max(1, math.ceil(duration / dt)) * dt

    def move(self, target, *, speed=0.15, acceleration=0.8, linear=True, keyik=False):
        axes = self.robot.body_axes if keyik else self.axes
        with self.robot.control_session(axes=axes) as state:
            start = self.robot.angles(side=self.name)
            initial = self.pose_at(start)
            path, duration = self.plan(
                start,
                initial,
                target_pose(target, initial),
                speed,
                linear,
                axes,
                acceleration=acceleration,
                keyik=keyik,
            )
            return self.follow(state, path, duration, axes)

    def pick_place(self, pick, place, *, clearance=0.055, keyik=False):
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
            axes=self.robot.body_axes if keyik else self.axes, gripper=True
        ) as state:
            self.gripper.open()
            self.move(above_pick, keyik=keyik)
            self.move(pick, keyik=keyik)
            closed = self.gripper.drive(CLOSED)
            self.move(above_pick, keyik=keyik)
            lifted = self.gripper.feedback()
            if locate is not None:
                place = point(locate())
                state.sample()
            above_place = [place[0], place[1], max(z, place[2] + clearance)]
            self.move(above_place, keyik=keyik)
            actual = self.move(place, keyik=keyik)
            placed = self.gripper.feedback()
            released = self.gripper.drive(0)
            self.move(above_place, keyik=keyik)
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

    def follow(self, state, path, duration, axes, jaw=None, hands=()):
        n = len(path) - 1
        delta = np.diff(path, axis=0)
        sample = np.empty_like(path[0])

        def command(control):
            elapsed = control.elapsed + control.dt
            if jaw is not None:
                self.gripper.command(*jaw, elapsed)
            u = min(elapsed / duration, 1.0)
            u = u * u * (3 - 2 * u)
            for move in hands:
                move(u)
            t = n * u
            k = min(int(t), n - 1)
            np.multiply(delta[k], t - k, out=sample)
            np.add(sample, path[k], out=sample)
            control.target[axes] = sample

        self.robot.execute(duration, command, fast=True)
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
