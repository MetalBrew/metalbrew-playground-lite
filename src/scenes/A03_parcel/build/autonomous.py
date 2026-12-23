import heapq
import itertools
from collections import Counter
from dataclasses import dataclass, field

import cv2
import numpy as np


@dataclass(frozen=True)
class CameraCalibration:
    intrinsic: np.ndarray
    camera_to_world: np.ndarray
    width: int = 640
    height: int = 480

    def project(self, points, *, near=None):
        camera = (
            np.atleast_2d(points) - self.camera_to_world[:3, 3]
        ) @ self.camera_to_world[:3, :3]
        depth = -camera[:, 2]
        if near is not None:
            np.maximum(depth, near, out=depth)
        return np.rint(
            np.column_stack(
                (
                    camera[:, 0] / depth * self.intrinsic[0, 0] + self.intrinsic[0, 2],
                    -camera[:, 1] / depth * self.intrinsic[1, 1] + self.intrinsic[1, 2],
                )
            )
        ).astype(np.int32)


@dataclass(frozen=True)
class Observation:
    time: float
    rgb: np.ndarray
    depth: np.ndarray


@dataclass(frozen=True)
class RobotState:
    time: float
    tcp: np.ndarray
    joints: np.ndarray
    gripper: np.ndarray
    ik_error: str
    robot_volumes: tuple[np.ndarray, np.ndarray, np.ndarray]
    grasped: np.ndarray


@dataclass(frozen=True)
class Command:
    tcp: np.ndarray
    gripper: np.ndarray


@dataclass
class Track:
    id: int
    kind: str
    center: np.ndarray
    size: np.ndarray
    basis: np.ndarray
    seen: float
    velocity: np.ndarray = field(default_factory=lambda: np.zeros(3))
    faces: dict = field(default_factory=dict)
    label_normal: np.ndarray | None = None
    label_center: np.ndarray | None = None
    label_up: bool = False
    top_visible: bool = False
    attempts: int = 0
    ready: float = 0.0
    locked: bool = False
    pending: dict | None = None
    rejected_until: dict = field(default_factory=dict)
    body_size: np.ndarray = field(default_factory=lambda: np.zeros(3))
    surface_basis: np.ndarray | None = None
    basis_hint: np.ndarray | None = None
    support_z: float = 0.8
    failed_moves: set = field(default_factory=set)
    deferred: str = ""


@dataclass
class Waypoint:
    name: str
    pose: np.ndarray
    grip: float
    seconds: float


@dataclass
class Action:
    track: int
    side: int
    name: str
    waypoints: list[Waypoint]
    start: float
    origin: np.ndarray
    initial_pose: np.ndarray
    id: int = 0
    phase: int = 0
    phase_start: float = field(init=False)
    expected_basis: np.ndarray | None = None
    expected_center: np.ndarray | None = None
    conveyor_velocity: np.ndarray = field(default_factory=lambda: np.zeros(3))
    prediction_time: float = 0.0
    track_until: float = 20.0
    elapsed: float = 0.0
    last_tick: float = field(init=False)
    linear_tangents: np.ndarray = field(init=False)
    angular_tangents: np.ndarray = field(init=False)
    rotations: np.ndarray = field(init=False)
    route: list = field(default_factory=list)
    move_key: tuple | None = None

    def __post_init__(self):
        self.phase_start = self.last_tick = self.start
        poses = [self.initial_pose] + [w.pose for w in self.waypoints]
        seconds = np.array([w.seconds for w in self.waypoints])
        linear = np.diff(np.array([p[:3, 3] for p in poses]), axis=0) / seconds[:, None]
        self.rotations = np.array(
            [
                cv2.Rodrigues(b[:3, :3] @ a[:3, :3].T)[0].ravel()
                for a, b in itertools.pairwise(poses)
            ]
        )
        angular = self.rotations / seconds[:, None]
        self.linear_tangents = np.zeros((len(poses), 3))
        self.angular_tangents = np.zeros((len(poses), 3))
        self.linear_tangents[1:-1] = (
            linear[:-1] * seconds[1:, None] + linear[1:] * seconds[:-1, None]
        ) / (seconds[:-1, None] + seconds[1:, None])
        vertical_turn = linear[:-1, 2] * linear[1:, 2] <= 0
        self.linear_tangents[1:-1, 2][vertical_turn] = 0
        for i, (first, second) in enumerate(itertools.pairwise(angular), 1):
            if first @ second > 0:
                self.angular_tangents[i] = (
                    first * seconds[i] + second * seconds[i - 1]
                ) / (seconds[i - 1] + seconds[i])

    def sample(self, i, fraction):
        first = self.initial_pose if i == 0 else self.waypoints[i - 1].pose
        waypoint = self.waypoints[i]
        t = fraction
        h = 3 * t * t - 2 * t * t * t
        a = t * (1 - t) ** 2 * waypoint.seconds
        b = t * t * (t - 1) * waypoint.seconds
        result = pose(
            first[:3, 3] * (1 - h)
            + waypoint.pose[:3, 3] * h
            + self.linear_tangents[i] * a
            + self.linear_tangents[i + 1] * b
        )
        vector = (
            self.rotations[i] * h
            + self.angular_tangents[i] * a
            + self.angular_tangents[i + 1] * b
        )
        result[:3, :3] = cv2.Rodrigues(vector)[0] @ first[:3, :3]
        return result


def pose(position, rotation=None):
    result = np.eye(4)
    result[:3, 3] = position
    if rotation is not None:
        result[:3, :3] = rotation
    return result


def rotation_about(axis, angle):
    axis = np.asarray(axis, dtype=float)
    return cv2.Rodrigues(axis * (angle / np.linalg.norm(axis)))[0]


def interpolate(first, second, fraction):
    delta = second[:3, :3] @ first[:3, :3].T
    rvec = cv2.Rodrigues(delta)[0].ravel()
    result = pose(first[:3, 3] * (1 - fraction) + second[:3, 3] * fraction)
    result[:3, :3] = cv2.Rodrigues(rvec * fraction)[0] @ first[:3, :3]
    return result


def boxes_overlap(first, second, margin=0.003):
    center, basis, size = first
    other_center, other_basis, other_size = second
    if np.any(
        np.abs(center - other_center)
        >= np.abs(basis) @ (size / 2) + np.abs(other_basis) @ (other_size / 2) + margin
    ):
        return False
    axes = np.concatenate(
        (
            basis.T,
            other_basis.T,
            np.cross(basis.T[:, None, :], other_basis.T[None, :, :]).reshape(-1, 3),
        )
    )
    lengths = np.linalg.norm(axes, axis=1)
    axes = axes[lengths > 1e-8] / lengths[lengths > 1e-8, None]
    extent = np.abs(axes @ basis) @ (size / 2)
    extent += np.abs(axes @ other_basis) @ (other_size / 2)
    return bool(np.all(np.abs(axes @ (center - other_center)) < extent + margin))


class ParcelPerception:
    def __init__(self, calibration, emit):
        self.calibration = calibration
        self.emit = emit
        self.tracks: list[Track] = []
        self.next_id = 1
        self.rng = np.random.default_rng(19)
        rows, cols = np.indices((calibration.height, calibration.width))
        k = calibration.intrinsic
        self.rays = np.stack(
            (
                (cols - k[0, 2]) / k[0, 0],
                -(rows - k[1, 2]) / k[1, 1],
                -np.ones_like(cols),
            ),
            axis=-1,
        )
        self.patch = np.zeros((calibration.height, calibration.width), dtype=np.uint8)
        self.patch_pixels = np.zeros_like(self.patch, dtype=bool)
        self.last_points = None
        self.last_mask = None
        self.time = 0.0

    def update(self, frame, state):
        delta_time = frame.time - self.time
        self.time = frame.time
        for old in self.tracks:
            old.top_visible = False
            old.center += old.velocity * delta_time
            if old.label_center is not None:
                old.label_center += old.velocity * delta_time
        extrinsic = self.calibration.camera_to_world
        points = (self.rays * frame.depth[..., None]) @ extrinsic[:3, :3].T + extrinsic[
            :3, 3
        ]
        self.last_points = points
        rgb = frame.rgb.astype(np.int16)
        brown = (
            (rgb[..., 0] > rgb[..., 1] * 1.035)
            & (rgb[..., 0] - rgb[..., 2] > 22)
            & (rgb[..., 1] > rgb[..., 2] * 1.12)
        )
        grey = (np.abs(rgb[..., 0] - rgb[..., 1]) < 13) & (
            np.abs(rgb[..., 1] - rgb[..., 2]) < 14
        )
        roi = (
            (points[..., 0] > 0.19)
            & (points[..., 0] < 0.519)
            & (np.abs(points[..., 1]) < 0.88)
            & (points[..., 2] > 0.808)
            & (points[..., 2] < 1.18)
        )
        foreground = points[roi]
        occluded = np.zeros(len(foreground), dtype=bool)
        for center, rotation, half in zip(*state.robot_volumes):
            delta = foreground - center
            selected = (~occluded) & np.all(
                np.abs(delta) < np.abs(rotation) @ half, axis=1
            )
            occluded[selected] = np.all(
                np.abs(delta[selected] @ rotation) < half, axis=1
            )
        roi[roi] = ~occluded
        mask = (roi & (brown | grey)).astype(np.uint8)
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        mask[~roi] = 0
        self.last_mask = mask
        count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
        normal_map = np.cross(np.gradient(points, axis=0), np.gradient(points, axis=1))
        horizontal = np.abs(normal_map[..., 2]) > 0.95 * np.linalg.norm(
            normal_map, axis=-1
        )
        segments = []
        for component in range(1, count):
            if stats[component, cv2.CC_STAT_AREA] < 50:
                continue
            selected = (labels == component) & roi
            cloud = points[selected]
            levels = []
            if (
                len(cloud)
                and brown[selected].mean() > 0.18
                and np.ptp(cloud[:, 2]) > 0.12
            ):
                heights = points[selected & horizontal, 2]
                bins, counts = np.unique(
                    np.rint(heights / 0.004).astype(int), return_counts=True
                )
                for index in np.argsort(counts)[::-1]:
                    height = bins[index] * 0.004
                    if counts[index] >= 60 and all(
                        abs(height - old) > 0.025 for old in levels
                    ):
                        levels.append(height)
                levels.sort()
            if len(levels) > 1:
                remaining = selected.copy()
                for index in range(len(levels) - 1, -1, -1):
                    lower = levels[index - 1] + 0.003 if index else 0.808
                    top_points = points[
                        selected & (np.abs(points[..., 2] - levels[index]) < 0.006)
                    ]
                    if len(top_points) < 30:
                        continue
                    rectangle = cv2.minAreaRect(top_points[:, :2].astype(np.float32))
                    footprint = cv2.boxPoints(rectangle)
                    edges = np.roll(footprint, -1, axis=0) - footprint
                    inside = np.ones(mask.shape, dtype=bool)
                    for corner, edge in zip(footprint, edges):
                        delta = points[..., :2] - corner
                        inside &= (
                            edge[0] * delta[..., 1] - edge[1] * delta[..., 0] > -0.0005
                        )
                    part = remaining & inside & (points[..., 2] >= lower)
                    segments.append((part, lower - 0.003 if index else None))
                    remaining &= ~part
            else:
                segments.append((selected, None))
        detections = []
        for selected, support in segments:
            cloud = points[selected]
            if len(cloud) < 50:
                continue
            colors = rgb[selected]
            bbox = np.ptp(cloud, axis=0)
            if max(bbox[:2]) > 0.29 or min(bbox[:2]) < 0.025:
                continue
            is_box = float(brown[selected].mean()) > 0.18
            if not is_box and (
                bbox[2] > 0.075 or max(bbox[:2]) < 0.085 or max(bbox[:2]) > 0.235
            ):
                continue
            if is_box and (bbox[2] > 0.19 or max(bbox[:2]) > 0.245):
                continue
            if is_box:
                selected &= brown | (
                    (rgb.min(axis=-1) > 112) & (np.ptp(rgb, axis=-1) < 28)
                )
                cloud = points[selected]
                colors = rgb[selected]
                if len(cloud) < 50:
                    continue
            top = np.percentile(cloud[:, 2], 95)
            if support is None:
                low = float(np.percentile(cloud[:, 2], 2))
                support = max(0.8, low - (0.003 if is_box else 0.012))
                if low < (0.82 if is_box else 0.84):
                    support = 0.8
            top_points = cloud[cloud[:, 2] > top - (0.006 if is_box else 0.012)]
            if len(top_points) < 12:
                continue
            rectangle = cv2.minAreaRect(top_points[:, :2].astype(np.float32))
            corners = cv2.boxPoints(rectangle)
            edges = np.roll(corners, -1, axis=0) - corners
            longest = np.argmax(np.linalg.norm(edges, axis=1))
            a = edges[longest].astype(float)
            a /= np.linalg.norm(a)
            if a[0] < 0:
                a *= -1
            basis = np.array(((a[0], -a[1], 0), (a[1], a[0], 0), (0, 0, 1)))
            xy = np.array(rectangle[0])
            height = top - support
            center = np.array((*xy, support + height / 2))
            planar = (cloud[:, :2] - xy) @ basis[:2, :2]
            dimensions = np.append(
                np.array(
                    (
                        np.linalg.norm(edges[longest]),
                        np.linalg.norm(edges[(longest + 1) % 4]),
                    )
                )
                if is_box
                else np.ptp(planar, axis=0),
                height,
            )
            if is_box and min(dimensions[:2]) < 0.055:
                continue
            white = (colors.min(axis=1) > (112 if is_box else 92)) & (
                np.ptp(colors, axis=1) < (28 if is_box else 25)
            )
            normal = None
            label_center = None
            label_up = False
            top_visible = False
            if is_box:
                top_corners = np.column_stack(
                    (xy + (corners - xy) * 0.82, np.full(4, top))
                )
                patch = self._patch(top_corners)
                top_visible = bool(
                    patch.sum() >= 30
                    and np.mean((roi & (np.abs(points[..., 2] - top) < 0.006))[patch])
                    > 0.96
                )
            if white.sum() > 12:
                white_points = cloud[white]
                label_center = white_points.mean(axis=0)
                _, _, vectors = np.linalg.svd(
                    white_points - label_center, full_matrices=False
                )
                normal = vectors[-1]
                if normal @ (extrinsic[:3, 3] - label_center) < 0:
                    normal *= -1
                label_up = bool(
                    normal[2] > (0.90 if is_box else 0.80)
                    and np.median(white_points[:, 2]) > top - 0.012
                )
            detections.append(
                (
                    center,
                    dimensions,
                    basis,
                    "box" if is_box else "bag",
                    normal,
                    label_up,
                    cloud,
                    white,
                    label_center,
                    top_visible,
                    support,
                )
            )
        used = set()
        for (
            center,
            size,
            basis,
            kind,
            normal,
            label_up,
            cloud,
            white,
            label_center,
            top_visible,
            support,
        ) in detections:
            candidates = [
                (
                    np.linalg.norm(t.center - center),
                    t,
                )
                for t in self.tracks
                if t.id not in used
                and t.kind == kind
                and (
                    t.locked
                    or t.pending is not None
                    or abs(t.support_z - support) < 0.03
                )
            ]
            best = min(candidates, key=lambda item: item[0], default=(1, None))
            track = (
                best[1]
                if best[0] < (0.22 if best[1] is not None and best[1].locked else 0.13)
                else None
            )
            if track is None:
                if any(
                    t.kind == kind
                    and abs(t.center[2] - center[2]) < 0.035
                    and np.linalg.norm((t.center - center)[:2]) < 0.07
                    for t in self.tracks
                ):
                    continue
                if any(
                    t.locked and np.linalg.norm((t.center - center)[:2]) < 0.22
                    for t in self.tracks
                ):
                    continue
                track = Track(
                    self.next_id, kind, center.copy(), size.copy(), basis, frame.time
                )
                track.body_size = size.copy()
                self.next_id += 1
                self.tracks.append(track)
                self.emit(
                    "detect",
                    time=frame.time,
                    track=track.id,
                    kind=kind,
                    center=center.tolist(),
                    size=size.tolist(),
                    support_z=float(support),
                    label_up=label_up,
                )
            used.add(track.id)
            dt = max(frame.time - track.seen, 0.001)
            if (
                kind == "box"
                and track.attempts == 0
                and np.any(size > track.body_size + 0.008)
            ):
                self.emit(
                    "shape_refined",
                    time=frame.time,
                    track=track.id,
                    before_size=track.body_size.tolist(),
                    size=size.tolist(),
                )
                track.body_size = size.copy()
                track.basis = basis
                track.faces.clear()
            partial = track.kind == "box" and min(size[:2]) < 0.75 * min(
                track.body_size[:2]
            )
            track.top_visible = top_visible and not partial and not track.locked
            if not track.locked and not partial:
                observed_velocity = track.velocity + (center - track.center) / dt
                if np.linalg.norm(observed_velocity) < 0.25:
                    track.velocity = 0.7 * track.velocity + 0.3 * observed_velocity
                track.basis = (
                    self._align_basis(track, basis, size, center)
                    if kind == "box"
                    else basis
                )
                track.surface_basis = basis
                track.support_z = support
                track.center = center
                track.size = size
                track.label_normal = normal
                track.label_center = label_center
                if kind == "box":
                    self._observe_faces(track, cloud, white)
            if label_up and not track.locked:
                track.label_up = True
            if track.locked:
                track.center = center
            if (
                track.pending is not None
                and frame.time >= track.ready
                and not track.locked
                and (
                    track.kind != "box"
                    or track.top_visible
                    or track.label_up
                    or set(track.faces.items())
                    - set(track.pending["before_faces"].items())
                    or (not partial and frame.time - track.ready > 0.2)
                )
            ):
                pending = track.pending
                changed = np.linalg.norm(
                    track.center - np.array(pending["before_center"])
                )
                succeeded = bool(track.label_up)
                result = "label_up" if succeeded else "not_up"
                if not succeeded and set(track.faces.items()) - set(
                    pending["before_faces"].items()
                ):
                    result = "revealed"
                if result == "not_up" and track.kind == "box" and not track.top_visible:
                    result = "pose_observed"
                if result == "not_up" and pending.get("move_key") is not None:
                    track.failed_moves.add(pending["move_key"])
                elif result in ("revealed", "label_up"):
                    track.failed_moves.clear()
                self.emit(
                    "action_result",
                    time=frame.time,
                    track=track.id,
                    action=pending["name"],
                    action_id=pending["id"],
                    label_up=succeeded,
                    moved=float(changed),
                    before_faces=pending["before_faces"],
                    after_faces=track.faces.copy(),
                    result=result,
                )
                track.pending = None
                track.basis_hint = None
            track.seen = frame.time
        for track in self.tracks:
            if track.pending is not None and frame.time - track.seen >= 3:
                self.emit(
                    "action_result",
                    time=frame.time,
                    track=track.id,
                    action=track.pending["name"],
                    action_id=track.pending["id"],
                    label_up=False,
                    result="unobserved",
                )
                track.pending = None
        self.tracks = [
            t
            for t in self.tracks
            if frame.time - t.seen < 10 and abs(t.center[1]) < 1.0
        ][-16:]
        return self.tracks

    @staticmethod
    def _align_basis(track, measured, size, center):
        reference = track.basis
        if track.basis_hint is not None:
            previous_error = np.linalg.norm(
                np.abs(measured.T @ reference) @ track.body_size - size
            )
            hint_error = np.linalg.norm(
                np.abs(measured.T @ track.basis_hint) @ track.body_size - size
            )
            expected_center = (
                track.pending.get("expected_center")
                if track.pending is not None
                else None
            )
            moved_as_planned = (
                expected_center is not None
                and np.linalg.norm(center - expected_center) < 0.05
            )
            if hint_error + 0.008 < previous_error or (
                moved_as_planned and hint_error <= previous_error + 0.003
            ):
                reference = track.basis_hint
        candidates = []
        for order in itertools.permutations(range(3)):
            for signs in itertools.product((-1, 1), repeat=3):
                basis = measured[:, order] * signs
                if np.linalg.det(basis) > 0.5:
                    difference = (
                        np.linalg.norm(np.array(size)[list(order)] - track.body_size)
                        / 0.1
                    )
                    score = np.trace(reference.T @ basis) - 2 * difference
                    candidates.append((score, basis))
        return max(candidates, key=lambda item: item[0])[1]

    def _patch(self, corners):
        self.patch.fill(0)
        cv2.fillConvexPoly(self.patch, self.calibration.project(corners), 1)
        np.not_equal(self.patch, 0, out=self.patch_pixels)
        return self.patch_pixels

    def _observe_faces(self, track, cloud, white):
        remaining = np.arange(len(cloud))
        camera = self.calibration.camera_to_world[:3, 3]
        for _ in range(3):
            if len(remaining) < 30:
                break
            sample = cloud[remaining]
            if len(sample) > 700:
                sample = sample[self.rng.choice(len(sample), 700, replace=False)]
            triples = sample[self.rng.integers(0, len(sample), (40, 3))]
            normals = np.cross(
                triples[:, 1] - triples[:, 0], triples[:, 2] - triples[:, 0]
            )
            lengths = np.linalg.norm(normals, axis=1)
            normals /= np.maximum(lengths[:, None], 1e-10)
            distances = np.abs(
                (sample[None] - triples[:, :1]) @ normals[..., None]
            ).squeeze(-1)
            good = (distances < 0.0025).sum(axis=1)
            index = int(np.argmax(good))
            normal = normals[index]
            plane = cloud[remaining]
            inliers = np.abs((plane - triples[index, 0]) @ normal) < 0.003
            indices = remaining[inliers]
            remaining = remaining[~inliers]
            if len(indices) < 35:
                continue
            visible = cloud[indices]
            face_mean = visible.mean(axis=0)
            if normal @ (camera - face_mean) < 0:
                normal *= -1
            local = track.basis.T @ normal
            axis = int(np.argmax(np.abs(local)))
            face = str(axis) + ("+" if local[axis] > 0 else "-")
            spans = np.linalg.svd(visible - face_mean, compute_uv=False) / np.sqrt(
                len(visible)
            )
            if (
                spans[1] < 0.010
                or normal @ (camera - face_mean) / np.linalg.norm(camera - face_mean)
                < 0.18
            ):
                continue
            if abs(local[axis]) < 0.9:
                continue
            other = [i for i in range(3) if i != axis]
            coverage = np.ptp((visible - track.center) @ track.basis[:, other], axis=0)
            has_label = white[indices].sum() >= 12
            if not has_label and normal[2] > 0.8 and not track.top_visible:
                continue
            if not has_label and np.any(coverage < 0.72 * track.body_size[other]):
                continue
            if not has_label:
                face_center = track.center.copy()
                face_center += (
                    track.basis[:, axis]
                    * np.sign(local[axis])
                    * track.body_size[axis]
                    / 2
                )
                corners = np.array(
                    [
                        face_center
                        + track.basis[:, other[0]]
                        * u
                        * track.body_size[other[0]]
                        * 0.46
                        + track.basis[:, other[1]]
                        * v
                        * track.body_size[other[1]]
                        * 0.46
                        for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))
                    ]
                )
                patch = self._patch(corners)
                on_plane = (np.abs((self.last_points - face_mean) @ normal) < 0.006) & (
                    self.last_mask != 0
                )
                if patch.sum() < 30 or np.mean(on_plane[patch]) < 0.94:
                    continue
            state = "label" if has_label else "no_label"
            if state == "no_label" and track.faces.get(face) in (
                "label",
                "inferred_label",
            ):
                continue
            if track.faces.get(face) != state:
                if state == "label":
                    track.faces = {
                        name: value
                        for name, value in track.faces.items()
                        if value == "no_label" or name == face
                    }
                track.faces[face] = state
                self.emit(
                    "face",
                    time=track.seen,
                    track=track.id,
                    face=face,
                    state=state,
                    evidence_pixels=len(indices),
                )


class SortingExecutor:
    def __init__(self, calibration, emit, reachability=None):
        self.reachability = reachability
        self.log = emit
        self.action_results = Counter()
        self.serial = 0
        self.perception = ParcelPerception(calibration, self.emit)
        self.actions: list[Action | None] = [None, None]
        self.home = np.array(
            [
                pose(
                    (0.38, 0.38 * sign, 1.18),
                    rotation_about((0, 1, 0), np.deg2rad(35))
                    @ self._horizontal_frame((1, 0, 0))
                    @ np.diag((1, sign, sign)),
                )
                for sign in (1, -1)
            ]
        )
        self.waiting = self.home.copy()
        self.linear_velocity = np.zeros((2, 3))
        self.last_update = None

    def emit(self, event, **data):
        if event == "action_result":
            self.action_results[data["result"]] += 1
        self.log(event, **data)

    def observe(self, frame, state):
        self.perception.update(frame, state)

    def update(self, state):
        tracks = self.perception.tracks
        now = state.time
        queues = [[], []]
        busy = {a.track for a in self.actions if a is not None}
        for track in tracks:
            if track.id in busy or track.label_up:
                continue
            reason = (
                "ATTEMPT LIMIT"
                if track.attempts >= 8
                else "RECOVERY"
                if track.ready > now
                else "VISUAL VERIFY"
                if track.pending is not None
                else "NOT OBSERVED"
                if now - track.seen > 0.25
                else "OUTSIDE AREA"
                if not -0.42 < track.center[1] < 0.40
                else "TOP OCCLUDED"
                if track.kind == "box"
                and not track.top_visible
                and track.faces.get(self._top_face(track.basis)) != "no_label"
                else ""
            )
            if reason:
                if reason != track.deferred:
                    self.emit("deferred", time=now, track=track.id, reason=reason)
                    track.deferred = reason
                continue
            if track.deferred in (
                "RECOVERY",
                "VISUAL VERIFY",
                "NOT OBSERVED",
                "OUTSIDE AREA",
                "TOP OCCLUDED",
            ):
                track.deferred = ""
            for side in range(2):
                if track.rejected_until.get(side, 0) > now:
                    continue
                other = self.actions[1 - side]
                if other is not None and abs(other.origin[1] - track.center[1]) < 0.28:
                    continue
                travel = np.linalg.norm(state.tcp[side, :3, 3] - track.center) / 0.85
                current = self.actions[side]
                if current is not None:
                    travel += (
                        sum(w.seconds for w in current.waypoints[current.phase :])
                        - current.elapsed
                    )
                deadline = (0.62 - track.center[1]) / max(0.015, track.velocity[1])
                score = deadline + travel
                queues[side].append((score, track))
        candidates = sorted(
            (
                (score, side, track)
                for side in range(2)
                if self.actions[side] is None
                for score, track in queues[side]
            ),
            key=lambda item: item[0],
        )
        for _, side, track in candidates:
            if self.actions[side] is None and not track.locked:
                if any(
                    a is not None and abs(a.origin[1] - track.center[1]) < 0.28
                    for a in self.actions
                ):
                    continue
                action = self._plan(track, side, state)
                if action is None:
                    track.rejected_until[side] = now + 0.5
                    continue
                self.serial += 1
                action.id = self.serial
                direction = (
                    action.waypoints[0].pose[:3, 3] - action.initial_pose[:3, 3]
                ) / action.waypoints[0].seconds
                action.linear_tangents[0] = np.where(
                    direction * self.linear_velocity[side] > 0,
                    np.sign(direction)
                    * np.minimum(
                        np.abs(self.linear_velocity[side]), 2 * np.abs(direction)
                    ),
                    0,
                )
                self.actions[side] = action
                track.deferred = ""
                track.locked = True
                track.attempts += 1
                self._emit_action(
                    "plan",
                    action,
                    now,
                    side=side,
                    route=action.route,
                    center=track.center.tolist(),
                    size=track.size.tolist(),
                    faces=track.faces.copy(),
                    joints=state.joints.tolist(),
                    waypoints=[
                        {
                            "phase": w.name,
                            "position": w.pose[:3, 3].tolist(),
                            "rotation": w.pose[:3, :3].tolist(),
                            "grip": w.grip,
                            "seconds": w.seconds,
                        }
                        for w in action.waypoints
                    ],
                )
        for side in range(2):
            queues[side] = [
                (score, track)
                for score, track in queues[side]
                if not track.locked
                and track.rejected_until.get(side, 0) <= now
                and not any(
                    action is not None
                    and abs(action.origin[1] - track.center[1]) < 0.28
                    for action in self.actions
                )
            ]
        command = Command(self.waiting.copy(), np.zeros(2))
        for side, action in enumerate(self.actions):
            if action is None:
                command.tcp[side] = self._idle(side, state)
                continue
            track = next((t for t in tracks if t.id == action.track), None)
            if track is None or action.origin[1] > 0.67 or now - action.start > 12:
                self._finish(action, track, now, False, "lost_or_timeout")
                continue
            waypoint = action.waypoints[action.phase]
            if track.kind == "bag" and waypoint.name == "lift":
                action.track_until = min(
                    action.track_until, action.phase_start - action.start + 0.08
                )
            shift = action.conveyor_velocity * (
                min(now - action.start, action.track_until) - action.prediction_time
            )
            destination = waypoint.pose.copy()
            destination[:3, 3] += shift
            step = now - action.last_tick
            action.last_tick = now
            action.elapsed += step
            fraction = min(action.elapsed / waypoint.seconds, 1)
            if action.phase == len(action.waypoints) - 1 and queues[side]:
                next_track = min(queues[side], key=lambda item: item[0])[1]
                direction = next_track.center[:2] - waypoint.pose[:2, 3]
                speed = 0.25 * direction / max(np.linalg.norm(direction), 1e-9)
                action.linear_tangents[-1, :2] = speed
            else:
                action.linear_tangents[-1] = 0
            target = action.sample(action.phase, fraction)
            target[:3, 3] += shift * (
                fraction * fraction * (3 - 2 * fraction) if action.phase == 0 else 1
            )
            command.tcp[side] = target
            command.gripper[side] = waypoint.grip
            if (
                waypoint.name in ("contact", "insert")
                and waypoint.seconds - action.elapsed
                < (0.06 if waypoint.name == "insert" else 0.09)
                and action.phase + 1 < len(action.waypoints)
            ):
                command.gripper[side] = action.waypoints[action.phase + 1].grip
            error = np.linalg.norm(state.tcp[side, :3, 3] - destination[:3, 3])
            rotation_error = float(
                np.linalg.norm(
                    cv2.Rodrigues(destination[:3, :3] @ state.tcp[side, :3, :3].T)[0]
                )
            )
            lag = np.linalg.norm(state.tcp[side, :3, 3] - target[:3, 3])
            angular_lag = float(
                np.linalg.norm(
                    cv2.Rodrigues(target[:3, :3] @ state.tcp[side, :3, :3].T)[0]
                )
            )
            rate = float(
                min(1.0, 0.035 / max(lag, 1e-9), 0.25 / max(angular_lag, 1e-9))
            )
            action.elapsed -= step * (1 - max(0.2, rate))
            timed_out = now - action.phase_start > waypoint.seconds + 0.5
            if timed_out and (lag > 0.085 or angular_lag > 0.5):
                self._emit_action(
                    "tracking_failure",
                    action,
                    now,
                    side=side,
                    phase=waypoint.name,
                    position_error=float(error),
                    rotation_error=rotation_error,
                    ik_error=state.ik_error,
                )
                track.rejected_until[side] = now + 3
                track.ready = now + 0.8
                self._finish(action, track, now, False, "tracking_error")
                command.tcp[side] = state.tcp[side]
                command.gripper[side] = 0
                continue
            if action.elapsed >= waypoint.seconds:
                if (
                    track.kind == "bag"
                    and waypoint.name in ("close", "lift")
                    and not state.grasped[side]
                ):
                    track.ready = now + 0.8
                    self._finish(
                        action,
                        track,
                        now,
                        False,
                        "empty_grasp" if waypoint.name == "close" else "lost_grasp",
                    )
                    command.tcp[side] = state.tcp[side]
                    command.gripper[side] = 0
                    continue
                self._emit_action(
                    "phase",
                    action,
                    now,
                    side=side,
                    phase=waypoint.name,
                    position_error=float(error),
                    rotation_error=rotation_error,
                    actual=state.tcp[side, :3, 3].tolist(),
                    ik_error=state.ik_error,
                    grip_actual=float(state.gripper[side]),
                )
                action.phase += 1
                action.phase_start = now
                action.elapsed -= waypoint.seconds
                if action.phase == len(action.waypoints):
                    track.locked = False
                    if action.expected_basis is not None:
                        track.basis_hint = action.expected_basis
                    track.ready = now
                    track.pending = {
                        "name": action.name,
                        "id": action.id,
                        "side": side,
                        "before_center": action.origin.tolist(),
                        "before_faces": track.faces.copy(),
                        "move_key": action.move_key,
                        "expected_center": (
                            action.expected_center
                            + action.conveyor_velocity
                            * (now - action.start - action.prediction_time)
                            if action.expected_center is not None
                            else None
                        ),
                    }
                    self._finish(action, track, now, None, "await_visual_verification")
        if self.last_update is not None and now > self.last_update:
            self.linear_velocity[:] = (
                command.tcp[:, :3, 3] - self.waiting[:, :3, 3]
            ) / (now - self.last_update)
        self.last_update = now
        self.waiting[:] = command.tcp
        return command

    def _idle(self, side, state):
        candidates = [
            track
            for track in self.perception.tracks
            if not track.label_up
            and not track.locked
            and track.attempts < 8
            and state.time - track.seen < 0.25
            and track.rejected_until.get(side, 0) <= state.time
            and -0.72 < track.center[1] < -0.42
            and side == 1
            and not any(
                action is not None and abs(action.origin[1] - track.center[1]) < 0.28
                for action in self.actions
            )
        ]
        result = self.home[side]
        if candidates:
            track = max(candidates, key=lambda item: item.center[1])
            result = pose(
                (
                    np.clip(track.center[0] - 0.035, 0.25, 0.40),
                    -0.46,
                    1.08,
                ),
                self.home[side, :3, :3],
            )
        fraction = 0.04
        return interpolate(state.tcp[side], result, fraction)

    def _emit_action(self, event, action, now, **data):
        self.emit(
            event,
            time=now,
            track=action.track,
            action=action.name,
            action_id=action.id,
            **data,
        )

    def _finish(self, action, track, now, success, reason):
        if track is not None:
            track.locked = False
        if success is False:
            self._emit_action(
                "action_result",
                action,
                now,
                label_up=False,
                result=reason,
            )
        self._emit_action(
            "action_end",
            action,
            now,
            side=action.side,
            result=reason,
            success=success,
        )
        self.actions[action.side] = None

    def _plan(self, track, side, state):
        if track.kind == "bag":
            directions = [
                track.basis[:, axis] * sign for axis in range(2) for sign in (-1, 1)
            ]
            options = [
                self._bag(track, side, state, direction) for direction in directions
            ]
            options.sort(
                key=lambda action: np.linalg.norm(
                    action.waypoints[1].pose[:3, 3] - state.tcp[side, :3, 3]
                )
            )
            for action in options:
                edge = action.waypoints[1].pose[:3, 3]
                if edge[0] > 0.49 or not self._tool_clear(track, action, state):
                    continue
                if (
                    self.reachability is None
                    or self.reachability(
                        state, side, action.waypoints[::2] + action.waypoints[-1:]
                    )
                    <= 1
                ):
                    return action
            self.emit(
                "plan_rejected",
                time=state.time,
                track=track.id,
                side=side,
                action="bag_flip",
                reason="unreachable_or_blocked",
            )
            return None
        return self._box(track, side, state)

    @staticmethod
    def _horizontal_frame(approach):
        a = np.asarray(approach, dtype=float)
        a /= np.linalg.norm(a)
        y = np.array((0.0, 0.0, 1.0))
        return np.column_stack((a, y, np.cross(a, y)))

    @staticmethod
    def _approach_seconds(first, second):
        return max(
            0.16,
            float(np.linalg.norm(first[:3, 3] - second[:3, 3])) / 0.85,
            float(np.linalg.norm(cv2.Rodrigues(second[:3, :3] @ first[:3, :3].T)[0]))
            / 4.5,
        )

    def _bag(self, track, side, state, direction):
        center = track.center.copy()
        center[1] += max(0, track.velocity[1]) * 2.5
        a = direction.copy()
        sign = 1 if side == 0 else -1
        level = self._horizontal_frame(a) @ np.diag((1, sign, sign))
        rotation = rotation_about(np.cross((0, 0, 1), a), np.deg2rad(35)) @ level
        length = float(np.abs(track.basis.T @ a) @ track.size)
        support = track.support_z
        edge = center - a * length / 2
        edge[2] = support + 0.025
        approach = edge - a * 0.035
        approach[2] = support + 0.10
        aligned = edge - a * 0.01
        if edge[0] < 0.23:
            aligned = edge + a * 0.025
            aligned[2] = support + 0.055
        inside = center - a * 0.012
        inside[2] = edge[2]
        lifted = inside.copy()
        lifted[2] = support + 0.14
        turning = lifted.copy()
        turning[2] = support + 0.16
        turned = rotation_about(a, np.pi) @ level
        half_turned = rotation_about(a, -sign * np.pi / 2) @ level
        lifting = interpolate(pose(lifted, rotation), pose(lifted, half_turned), 0.25)
        landed = lifted.copy()
        landed[2] = support + 0.10
        retreat = landed - a * 0.07
        retreat[2] = support + 0.24
        waypoints = [
            Waypoint(
                "approach",
                pose(approach, rotation),
                0,
                self._approach_seconds(state.tcp[side], pose(approach, rotation)),
            ),
            Waypoint("align_edge", pose(aligned, rotation), 0, 0.24),
            Waypoint("insert", pose(inside, rotation), 0, 0.4),
            Waypoint("lift", lifting, 1.0, 0.32),
            Waypoint(
                "turn_half",
                pose(turning, half_turned),
                1.0,
                0.4,
            ),
            Waypoint("turn", pose(landed, turned), 1.0, 0.45),
            Waypoint("withdraw", pose(retreat, turned), 0, 0.32),
        ]
        return Action(
            track.id,
            side,
            "bag_flip",
            waypoints,
            state.time,
            center,
            state.tcp[side].copy(),
            conveyor_velocity=np.array((0.0, max(0.0, track.velocity[1]), 0.0)),
            prediction_time=2.5,
        )

    @staticmethod
    def _top_face(basis):
        axis = int(np.argmax(np.abs(basis[2])))
        return str(axis) + ("+" if basis[2, axis] > 0 else "-")

    def _blocked(self, track, volume, seconds, state, *, tool=False):
        rail = (np.array((0.535, 0, 0.82)), np.eye(3), np.array((0.02, 1.8, 0.05)))
        if boxes_overlap(volume, rail):
            return True
        if tool:
            floor = (
                np.array((0.38, 0, 0.735)),
                np.eye(3),
                np.array((0.36, 1.88, 0.07)),
            )
            belt = (np.array((0.36, 0, 0.785)), np.eye(3), np.array((0.32, 1.8, 0.03)))
            if boxes_overlap(volume, floor, 0) or (
                track.kind == "box" and boxes_overlap(volume, belt, 0)
            ):
                return True
        bottom = volume[0][2] - np.abs(volume[1][2]) @ volume[2] / 2
        for other in self.perception.tracks:
            if other.id == track.id or state.time - other.seen > 0.6:
                continue
            basis = (
                other.surface_basis if other.surface_basis is not None else other.basis
            )
            center = other.center + other.velocity * seconds
            top = center[2] + np.abs(basis[2]) @ other.size / 2
            if top <= track.support_z + 0.005 and bottom >= top - (
                0.03 if tool else 0.002
            ):
                continue
            if boxes_overlap(volume, (center, basis, other.size)):
                return True
        return False

    def _tool_clear(self, track, action, state):
        elapsed = 0.0
        for phase, waypoint in enumerate(action.waypoints):
            for fraction in (0.0, 0.5, 1.0):
                seconds = elapsed + fraction * waypoint.seconds
                target = action.sample(phase, fraction)
                target[:3, 3] += (
                    action.conveyor_velocity
                    * (min(seconds, action.track_until) - action.prediction_time)
                    * (fraction * fraction * (3 - 2 * fraction) if phase == 0 else 1)
                )
                volume = (
                    target[:3, 3] - target[:3, 0] * 0.065,
                    target[:3, :3],
                    np.array((0.16, 0.10 if waypoint.grip < 0.5 else 0.055, 0.055)),
                )
                if self._blocked(track, volume, seconds, state, tool=True):
                    return False
            elapsed += waypoint.seconds
        return True

    def _box_routes(self, track, state, label_normal):
        surface = (
            track.surface_basis if track.surface_basis is not None else track.basis
        )
        camera = self.perception.calibration.camera_to_world[:3, 3]
        unknown = []
        for axis in range(3):
            for sign in (-1, 1):
                face = str(axis) + ("+" if sign > 0 else "-")
                if track.faces.get(face) not in ("no_label", "label", "inferred_label"):
                    unknown.append(track.basis[:, axis] * sign)
        initial_view = camera - track.center
        initial_view /= np.linalg.norm(initial_view)
        queue = [(0.0, 0, track.center.copy(), np.eye(3), [])]
        seen = {}
        routes = []
        serial = 0
        expanded = 0
        velocity = np.array((0.0, max(0, track.velocity[1]), 0.0))
        while queue and expanded < 96:
            cost, _, center, transform, route = heapq.heappop(queue)
            expanded += 1
            basis = transform @ surface
            vertical = int(np.argmax(np.abs(basis[2])))
            moves = [
                ("roll", basis[:, axis] * sign, track.size[axis])
                for axis in range(3)
                if axis != vertical
                for sign in (-1, 1)
            ]
            moves.extend(("yaw", np.array((0.0, 0.0, sign)), 0.0) for sign in (-1, 1))
            for kind, direction, width in moves:
                axis = np.cross((0, 0, 1), direction) if kind == "roll" else direction
                turn = rotation_about(axis, np.pi / 2)
                pivot = center.copy()
                if kind == "roll":
                    pivot += direction * width / 2
                    pivot[2] = track.support_z
                destination = pivot + turn @ (center - pivot)
                transformed = turn @ transform
                after = transformed @ surface
                half = np.abs(after) @ track.size / 2
                if destination[0] - half[0] < 0.2 or destination[0] + half[0] > 0.522:
                    continue
                seconds = cost + (1.35 if kind == "roll" else 1.25)
                future_y = destination[1] + velocity[1] * seconds
                if not -0.55 < future_y < 0.58:
                    continue
                clear = True
                for fraction in np.linspace(0, 1, 9):
                    partial = rotation_about(axis, fraction * np.pi / 2)
                    time = cost + fraction * (seconds - cost) + 0.5
                    volume = (
                        pivot + partial @ (center - pivot) + velocity * time,
                        partial @ basis,
                        track.size,
                    )
                    if self._blocked(track, volume, time, state):
                        clear = False
                        break
                if not clear:
                    continue
                move = (kind, direction, turn, width, destination, transformed)
                path = route + [move]
                first = path[0]
                first_key = (first[0], *np.round(first[1], 2))
                key = (
                    *np.rint(destination / 0.025).astype(int),
                    *np.round(transformed.ravel(), 3),
                    first_key,
                )
                if seen.get(key, float("inf")) <= seconds:
                    continue
                seen[key] = seconds
                view = camera - destination
                view /= np.linalg.norm(view)
                if label_normal is not None:
                    gain = int((transformed @ label_normal)[2] > 0.8)
                    objective = seconds
                else:
                    gain = 0.0
                    for normal in unknown:
                        turned = transformed @ normal
                        if turned[2] > 0.8 and normal[2] < 0.8:
                            gain += 1.5
                        elif turned @ view > 0.35 and normal @ initial_view < 0.25:
                            gain += 1
                    objective = seconds / max(gain, 1e-9)
                if gain:
                    routes.append((objective, seconds, path))
                elif len(path) < 3:
                    serial += 1
                    heapq.heappush(
                        queue, (seconds, serial, destination, transformed, path)
                    )
        return sorted(routes, key=lambda item: (item[0], len(item[2]), item[1]))

    def _box(self, track, side, state):
        confirmed = [face for face, value in track.faces.items() if value == "no_label"]
        all_faces = {str(axis) + sign for axis in range(3) for sign in ("+", "-")}
        if len(confirmed) == 5:
            missing = next(iter(all_faces - set(confirmed)))
            if track.faces.get(missing) not in ("label", "inferred_label"):
                track.faces[missing] = "inferred_label"
                self.emit(
                    "infer_label",
                    time=state.time,
                    track=track.id,
                    face=missing,
                    evidence=confirmed,
                )
        label_normal = track.label_normal
        if label_normal is None:
            for face, value in track.faces.items():
                if value in ("label", "inferred_label"):
                    label_normal = track.basis[:, int(face[0])] * (
                        1 if face[1] == "+" else -1
                    )
                    break
        if label_normal is not None and label_normal[2] > 0.8:
            track.deferred = "VERIFY LABEL"
            return None
        routes = self._box_routes(track, state, label_normal)
        center = track.center.copy()
        center[1] += max(0, track.velocity[1]) * 1.8
        attempted = set()
        clear_paths = 0
        for _, _, route in routes:
            kind, direction, turn, width, _, _ = route[0]
            key = (
                self._top_face(track.basis),
                kind,
                *np.round(track.basis.T @ direction, 1),
            )
            variants = range(4) if kind == "yaw" else range(3)
            for variant in variants:
                attempt = (*key, variant)
                if attempt in attempted or attempt in track.failed_moves:
                    continue
                attempted.add(attempt)
                action = (
                    self._yaw(track, side, state, center, direction[2], variant)
                    if kind == "yaw"
                    else self._roll(
                        track,
                        side,
                        state,
                        center,
                        label_normal,
                        direction,
                        turn,
                        width,
                        55 if variant else 35,
                        variant == 2,
                    )
                )
                if not self._tool_clear(track, action, state):
                    continue
                clear_paths += 1
                if (
                    self.reachability is not None
                    and self.reachability(
                        state, side, action.waypoints[::2] + action.waypoints[-1:]
                    )
                    > 1
                ):
                    continue
                action.route = [
                    {
                        "action": step[0],
                        "direction": step[1].tolist(),
                        "center": step[4].tolist(),
                    }
                    for step in route
                ]
                action.move_key = attempt
                return action
        track.deferred = "UNREACHABLE" if clear_paths else "NO CLEAR ROUTE"
        self.emit(
            "plan_rejected",
            time=state.time,
            track=track.id,
            side=side,
            action="box_plan",
            reason="unreachable" if clear_paths else "blocked",
            routes=len(routes),
        )
        return None

    def _yaw(self, track, side, state, center, sign, corner_index):
        surface = (
            track.surface_basis if track.surface_basis is not None else track.basis
        )
        corners = [
            surface[:, 0] * u * track.size[0] / 2
            + surface[:, 1] * v * track.size[1] / 2
            for u, v in itertools.product((-1, 1), repeat=2)
        ]
        corners.sort(
            key=lambda radial: np.linalg.norm(center + radial - state.tcp[side, :3, 3])
        )
        radial = corners[corner_index]
        tangent = np.cross((0, 0, sign), radial)
        tangent /= np.linalg.norm(tangent)
        rotation = self._horizontal_frame(tangent) @ rotation_about(
            (1, 0, 0), np.pi / 2
        )
        rotation = rotation @ np.diag(
            (1, 1 if side == 0 else -1, 1 if side == 0 else -1)
        )
        start = center + radial - tangent * 0.006
        start[2] = track.support_z + track.size[2] * 0.55
        above = start - tangent * 0.045
        above[2] += 0.09
        waypoints = [
            Waypoint(
                "approach",
                pose(above, rotation),
                1,
                self._approach_seconds(state.tcp[side], pose(above, rotation)),
            ),
            Waypoint("contact", pose(start, rotation), 1, 0.2),
        ]
        for angle in np.linspace(0, sign * np.pi / 2, 7)[1:]:
            turn = rotation_about((0, 0, 1), angle)
            position = center + turn @ (start - center)
            position[2] = start[2]
            waypoints.append(
                Waypoint(
                    f"yaw_{abs(np.rad2deg(angle)):.0f}",
                    pose(position, turn @ rotation),
                    1,
                    0.13,
                )
            )
        withdrawn = waypoints[-1].pose.copy()
        withdrawn[2, 3] = max(1.04, track.support_z + track.size[2] + 0.09)
        waypoints.append(Waypoint("withdraw", withdrawn, 1, 0.22))
        turn = rotation_about((0, 0, 1), sign * np.pi / 2)
        return Action(
            track.id,
            side,
            "box_yaw",
            waypoints,
            state.time,
            center,
            state.tcp[side].copy(),
            expected_basis=turn @ track.basis,
            expected_center=center.copy(),
            conveyor_velocity=np.array((0.0, max(0, track.velocity[1]), 0.0)),
            prediction_time=1.8,
        )

    def _roll(
        self,
        track,
        side,
        state,
        center,
        label_normal,
        a,
        turn,
        width,
        tilt,
        press=False,
    ):
        half = width / 2
        height = track.size[2]
        support = track.support_z
        if not press:
            rotation = (
                rotation_about(np.cross((0, 0, 1), a), np.deg2rad(tilt))
                @ self._horizontal_frame(a)
                @ np.diag((1, 1 if side == 0 else -1, 1 if side == 0 else -1))
            )
        start = center - a * half
        start[2] = support + height
        if not press:
            start += rotation[:, 0] * (0.02 if tilt == 35 else 0.015)
        else:
            rotation = (
                rotation_about(np.cross((0, 0, 1), a), np.deg2rad(-55))
                @ self._horizontal_frame(-a)
                @ rotation_about((1, 0, 0), np.pi / 2)
                @ np.diag((1, 1 if side == 0 else -1, 1 if side == 0 else -1))
            )
            start = center + a * (half - 0.012)
            start[2] = support + height - (0.008 if width > 1.25 * height else 0.003)
        above = start + a * (0.045 if press else -0.045)
        above[2] += 0.08
        pivot = center + a * half
        pivot[2] = support
        sweep = []
        end_angle = (
            min(np.deg2rad(78), np.arctan2(width, height) + np.deg2rad(18))
            if press
            else np.pi / 2
        )
        for angle in np.linspace(0, end_angle, 7)[1:]:
            partial_turn = rotation_about(np.cross((0, 0, 1), a), angle)
            contact = pivot + partial_turn @ (start - pivot)
            sweep.append(
                Waypoint(
                    f"roll_{np.rad2deg(angle):.0f}",
                    pose(contact, rotation if press else partial_turn @ rotation),
                    1.0,
                    0.13,
                )
            )
        released = sweep[-1].pose.copy()
        released[:3, 3] += a * (0 if press else 0.035)
        released[2, 3] += 0.045
        withdrawn = released.copy()
        withdrawn[2, 3] = max(1.04, support + width + 0.08)
        withdrawn[0, 3] = np.clip(withdrawn[0, 3] - 0.07, 0.20, 0.44)
        name = "box_reveal"
        if label_normal is not None:
            name = "box_label_up" if (turn @ label_normal)[2] > 0.8 else "box_prepare"
        name += "_press" if press else "_hook"
        waypoints = [
            Waypoint(
                "approach",
                pose(above, rotation),
                1.0 if press else 0,
                self._approach_seconds(state.tcp[side], pose(above, rotation)),
            ),
            Waypoint("contact", pose(start, rotation), 1.0 if press else 0, 0.24),
        ]
        waypoints.extend(sweep)
        waypoints.extend(
            (
                Waypoint("clear_edge", released, 1.0 if press else 0, 0.12),
                Waypoint("withdraw", withdrawn, 1.0 if press else 0, 0.18),
            )
        )
        return Action(
            track.id,
            side,
            name,
            waypoints,
            state.time,
            center,
            state.tcp[side].copy(),
            expected_basis=turn @ track.basis,
            expected_center=np.array(
                (
                    *(center + a * ((width + height) / 2))[:2],
                    support + width / 2,
                )
            ),
            conveyor_velocity=np.array((0.0, max(0.0, track.velocity[1]), 0.0)),
            prediction_time=1.8,
        )
