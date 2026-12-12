from itertools import combinations
from typing import NamedTuple

import cv2
import numpy as np
from numpy.typing import NDArray
from PIL import Image, ImageDraw, ImageFont

from .layout import (
    D_LEFT,
    D_RIGHT,
    HANDLE_TOP,
    IMAGE_SIZE,
    K_LEFT,
    K_RIGHT,
    LEFT_BASIS,
    LEFT_ORIGIN,
    MARKER_LIFT,
    RIGHT_FROM_LEFT,
    SLOT_FLOOR,
    SLOT_XY,
    TABLE_Z,
    TAG_EDGE,
    TAG_IDS,
    TRAY_TAGS,
    TRAY_TOP,
)

aruco = cv2.aruco
params = aruco.DetectorParameters()
params.cornerRefinementMethod = aruco.CORNER_REFINE_SUBPIX
params.minMarkerPerimeterRate = 0.012
detector = aruco.ArucoDetector(
    aruco.getPredefinedDictionary(aruco.DICT_APRILTAG_16h5), params
)
contrast = cv2.createCLAHE(2.0, (16, 12))


class TagPose(NamedTuple):
    position: NDArray[np.float64]
    yaw: float
    stereo_height: float | None


def detect(eye):
    gray = cv2.cvtColor(eye, cv2.COLOR_BGR2GRAY)
    markers = {}
    for source, scale in ((gray, 2), (contrast.apply(gray), 2), (gray, 1)):
        pixels = cv2.resize(
            source, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC
        )
        corners, ids, _ = detector.detectMarkers(pixels)
        if ids is not None:
            for tag, points in zip(ids.flat, corners):
                markers.setdefault(int(tag), (points.reshape(4, 2) + 0.5) / scale - 0.5)
    return markers


def stereo_markers(image):
    left, right = np.split(image, 2, axis=1)
    return detect(left), detect(right)


def eye_rays(markers, size, intrinsics, distortion):
    scale = np.array(size) / IMAGE_SIZE
    camera = intrinsics.copy()
    camera[:2] *= scale[:, None]
    camera[:2, 2] += (scale - 1) / 2
    return {
        tag: cv2.undistortPoints(pixels, camera, distortion).reshape(-1, 2)
        for tag, pixels in markers.items()
        if tag in TAG_IDS
    }


def on_plane(rays, rotation, origin, height):
    world = np.c_[rays, np.ones(len(rays))] @ rotation.T
    if np.any(world[:, 2] >= 0):
        return None
    corners = origin + world * ((height - origin[2]) / world[:, 2:])
    edges = np.linalg.norm(np.roll(corners, -1, axis=0) - corners, axis=1)
    if np.max(np.abs(edges - TAG_EDGE)) > 0.25 * TAG_EDGE:
        return None
    return corners


def fit_board(local, world):
    p = local - local.mean(axis=0)
    q = world - world.mean(axis=0)
    yaw = np.arctan2(np.sum(p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]), np.sum(p * q))
    return world.mean(axis=0) - rotation2(yaw) @ local.mean(axis=0), yaw


def board(tags):
    visible = sorted(TRAY_TAGS.keys() & tags.keys())
    local = np.array([TRAY_TAGS[i] for i in visible])
    world = np.array([tags[i].position[:2] for i in visible])
    best = None
    for pair in combinations(range(len(visible)), 2):
        a, b = pair
        origin, yaw = fit_board(local[[a, b]], world[[a, b]])
        errors = np.linalg.norm(world - (origin + local @ rotation2(yaw).T), axis=1)
        inliers = errors <= TAG_EDGE / 2
        if not (inliers[a] and inliers[b]):
            continue
        score = (-np.count_nonzero(inliers), np.mean(errors[inliers] ** 2))
        if best is None or score < best[0]:
            best = score, inliers
    if best is not None:
        mask = best[1]
        return fit_board(local[mask], world[mask])
    return None


def rotation2(yaw):
    c, s = np.cos(yaw), np.sin(yaw)
    return np.array([[c, -s], [s, c]])


def stereo_height(left, right, heights):
    homogeneous = cv2.triangulatePoints(np.eye(3, 4), RIGHT_FROM_LEFT, left.T, right.T)
    if np.any(np.abs(homogeneous[3]) < 1e-8):
        return None
    points = (homogeneous[:3] / homogeneous[3]).T
    right_points = points @ RIGHT_FROM_LEFT[:, :3].T + RIGHT_FROM_LEFT[:, 3]
    for reconstruction, observed in ((points, left), (right_points, right)):
        depth = reconstruction[:, 2:]
        if np.any(depth <= 0):
            return None
        error = np.linalg.norm(reconstruction[:, :2] / depth - observed, axis=1)
        if np.max(error) > 0.004:
            return None
    z = float((LEFT_ORIGIN + LEFT_BASIS @ points.mean(axis=0))[2])
    return z if np.min(np.abs(np.asarray(heights) - z)) <= 0.035 else None


def identify(image, markers=None):
    left_pixels, right_pixels = stereo_markers(image) if markers is None else markers
    size = image.shape[1] // 2, image.shape[0]
    left = eye_rays(left_pixels, size, K_LEFT, D_LEFT)
    right = eye_rays(right_pixels, size, K_RIGHT, D_RIGHT)
    tags = {}
    right_basis = LEFT_BASIS @ RIGHT_FROM_LEFT[:, :3].T
    right_origin = LEFT_ORIGIN - right_basis @ RIGHT_FROM_LEFT[:, 3]
    visible = left.keys() | right.keys()
    for i in sorted(visible, key=lambda tag: (tag not in TRAY_TAGS, tag)):
        rays = []
        for eye, rotation, origin in (
            (left, LEFT_BASIS, LEFT_ORIGIN),
            (right, right_basis, right_origin),
        ):
            if i in eye:
                rays.append((eye[i], rotation, origin))
        if i in TRAY_TAGS:
            heights = (TABLE_Z + TRAY_TOP + MARKER_LIFT,)
        elif i >= 10:
            heights = (TABLE_Z + SLOT_FLOOR + MARKER_LIFT,)
        else:
            height = TABLE_Z + HANDLE_TOP + MARKER_LIFT
            heights = (height, height + SLOT_FLOOR)
        measured_z = (
            stereo_height(left[i], right[i], heights) if len(rays) == 2 else None
        )
        if len(heights) == 1:
            chosen = heights[0]
        elif (fixture := board(tags)) is not None:
            tray, yaw = fixture
            slot_xy = tray + rotation2(yaw) @ SLOT_XY[i]
            candidates = [
                p for eye in rays if (p := on_plane(*eye, heights[1])) is not None
            ]
            in_tray = (
                candidates
                and np.linalg.norm(np.mean(candidates, axis=(0, 1))[:2] - slot_xy)
                < 0.035
            )
            chosen = heights[int(bool(in_tray))]
        elif measured_z is not None:
            chosen = min(heights, key=lambda height: abs(height - measured_z))
        else:
            continue
        planes = [p for eye in rays if (p := on_plane(*eye, chosen)) is not None]
        if not planes or (
            len(planes) == 2
            and measured_z is None
            and np.max(np.linalg.norm(planes[0] - planes[1], axis=1)) > TAG_EDGE / 2
        ):
            continue
        world = np.mean(planes, axis=0)
        directions = np.roll(world, -1, axis=0) - world
        x_axis = directions[0] - directions[2]
        y_axis = directions[1] - directions[3]
        axis = x_axis[:2] + np.array([-y_axis[1], y_axis[0]])
        tags[i] = TagPose(world.mean(axis=0), np.arctan2(axis[1], axis[0]), measured_z)
    return tags


def fuse_tags(frames):
    samples = {}
    for frame in frames:
        for tag, pose in frame.items():
            samples.setdefault(tag, []).append(pose)
    fused = {}
    for tag, observations in samples.items():
        heights = [
            pose.stereo_height
            for pose in observations
            if pose.stereo_height is not None
        ]
        fused[tag] = TagPose(
            np.median([pose.position for pose in observations], axis=0),
            np.angle(
                np.mean(np.exp(1j * np.array([pose.yaw for pose in observations])))
            ),
            float(np.median(heights)) if heights else None,
        )
    return fused


class Observation:
    def __init__(self, required, *, obstacles=(), stereo=None):
        self.required = set(required)
        if stereo is not None:
            self.required.add(stereo)
        self.obstacles = set(obstacles)
        self.stereo = stereo
        self.frames = []
        self.preview = None

    def add(self, image):
        markers = stereo_markers(image)
        frame = identify(image, markers)
        self.frames.append(frame)
        coverage = len(self.required & frame.keys()), len(frame)
        if self.preview is None or coverage >= self.preview[0]:
            self.preview = coverage, image, markers
        if any(sum(tag in frame for frame in self.frames) < 3 for tag in self.required):
            return None
        tags = fuse_tags(self.frames)
        if not tags.keys() >= self.obstacles or board(tags) is None:
            return None
        if self.stereo is not None and tags[self.stereo].stereo_height is None:
            return None
        _, preview_image, preview_markers = self.preview
        return tags, tag_overlay(preview_image, preview_markers)


def tag_offsets(tags):
    origin, yaw = board(tags)
    world_to_tray = rotation2(yaw).T
    return {
        i: (world_to_tray @ (tags[i].position[:2] - origin) - xy, tags[i].yaw - yaw)
        for i, xy in enumerate(SLOT_XY)
    }


def piece_poses(tags, offsets):
    poses = tags.copy()
    for i in tags.keys() & offsets.keys():
        position, tag_yaw, height = tags[i]
        offset, yaw_offset = offsets[i]
        yaw = tag_yaw - yaw_offset
        xy = position[:2] - rotation2(yaw) @ offset
        poses[i] = TagPose(np.r_[xy, position[2]], yaw, height)
    return poses


def tag_overlay(image, markers):
    left = image[:, : image.shape[1] // 2]
    height, width = left.shape[:2]
    preview = Image.fromarray(left[:, :, ::-1])
    preview.thumbnail((960, 720), Image.Resampling.BILINEAR)
    draw = ImageDraw.Draw(preview)
    scale = np.array([preview.width / width, preview.height / height])
    font = ImageFont.load_default(size=16)
    color = "#00ff9d"
    detections = markers[0]
    boxes = {
        tag: detections[tag] * scale for tag in sorted(TAG_IDS & detections.keys())
    }
    occupied = [
        (*corners.min(axis=0), *corners.max(axis=0)) for corners in boxes.values()
    ]
    for tag, corners in boxes.items():
        points = [tuple(point) for point in corners.tolist()]
        draw.line(points + points[:1], fill=color, width=2)
        label = tag_label_box(corners.mean(axis=0), occupied, preview.size)
        if label is not None:
            occupied.append(label)
            x0, y0, x1, y1 = label
            draw.text(
                ((x0 + x1) / 2, (y0 + y1) / 2),
                f"{tag:02d}",
                font=font,
                fill=color,
                anchor="mm",
            )
    return preview


def tag_label_box(origin, occupied, extent):
    x, y = origin
    width, height = extent
    directions = ((0, -1), (0, 1), (-1, 0), (1, 0), (-1, -1), (1, -1), (-1, 1), (1, 1))
    for distance in range(1, 5):
        for dx, dy in directions:
            cx = min(max(x + dx * distance * 17, 10), width - 10)
            cy = min(max(y + dy * distance * 14, 9), height - 9)
            box = x0, y0, x1, y1 = cx - 10, cy - 8, cx + 10, cy + 8
            if all(
                x1 + 3 <= a or b + 3 <= x0 or y1 + 3 <= c or d + 3 <= y0
                for a, c, b, d in occupied
            ):
                return box
    return None


def calibration_summary(offsets):
    lines = ["贴标偏差（拼板坐标系）"]
    for i, ((x, y), yaw) in sorted(offsets.items()):
        degrees = (np.rad2deg(yaw) + 180) % 360 - 180
        lines.append(
            f"Tag {i:02d}：X {x * 1000:+z.2f} mm，Y {y * 1000:+z.2f} mm，"
            f"偏角 {degrees:+z.2f}°"
        )
    return "\n".join(lines)


def pose_summary(pose):
    position, yaw, height = pose
    xyz = ", ".join(f"{value:.3f}" for value in position)
    stereo = "未测得" if height is None else f"{height:.3f} m"
    return f"[{xyz}] m，偏航 {np.rad2deg(yaw):+.1f}°，双目 Z {stereo}"


def observation_summary(i, tags):
    (x, y), yaw = board(tags)
    corners = "、".join(str(tag) for tag in sorted(TRAY_TAGS.keys() & tags.keys()))
    return (
        f"拼板 Tag {i:02d}：{pose_summary(tags[i])}\n"
        f"托盘：[{x:.3f}, {y:.3f}] m，偏航 {np.rad2deg(yaw):+.1f}°\n"
        f"可见托盘标签：{corners}"
    )
