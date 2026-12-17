"""Wrist measurements expressed as the tool pose that would center the grasp."""

from dataclasses import dataclass

import cv2 as cv
import numpy as np

from metalbrew_playground.geometry import Pose, rotation_error

from .planner import rz, turn
from .vision import View

TAG = np.array([[-1, 1, 0], [1, 1, 0], [1, -1, 0], [-1, -1, 0]]) * 0.012


def tag_pose(view, corners):
    # Undistorted corners, ordered by the decoded tag (including its yaw).
    fx, fy = np.broadcast_to(view.f, (2,))
    intrinsics = np.diag([fx, fy, 1.0])
    intrinsics[:2, 2] = view.center
    ok, r, t = cv.solvePnP(TAG, corners, intrinsics, None)
    if not ok or not np.isfinite(t).all() or t[2, 0] <= 0:
        raise ValueError("invalid tag depth")
    p = view.xyz + view.rotation @ t.ravel()
    R = view.rotation @ cv.Rodrigues(r)[0]
    error = np.linalg.norm(view.project(p + TAG @ R.T) - corners, axis=1)
    if not np.isfinite(error).all() or error.max() > 1.8:
        raise ValueError("tag reprojection")
    return Pose(p, R)


class TagGrip:
    def __init__(self, marker, offset, basis):
        self.marker = marker
        self.offset = offset
        self.basis = basis
        self.relative = None

    def rectify(self, view, expected):
        # Search a fronto-parallel patch around the last relative pose. Only a
        # newly decoded ID and new corners can produce a measurement.
        if self.relative is None:
            raise ValueError(f"missing Tag {self.marker}")
        pos, rot = self.relative
        p = expected.position + expected.rotation @ pos
        R = expected.rotation @ rot
        src = view.project(p + TAG @ R.T).astype("f")
        dst = np.float32([[64, 64], [224, 64], [224, 224], [64, 224]])
        M = cv.getPerspectiveTransform(src, dst)
        patch = View(
            cv.warpPerspective(view.rgb, M, (288, 288)), view.xyz, view.rotation, view.f
        )
        corners = patch.corners([self.marker])[self.marker]
        return cv.perspectiveTransform(corners[None], np.linalg.inv(M))[0]

    def __call__(self, view, expected):
        corners = view.corners([]).get(self.marker)
        if corners is None:
            corners = self.rectify(view, expected)
        pose = tag_pose(view, corners)
        self.relative = (
            expected.rotation.T @ (pose.position - expected.position),
            expected.rotation.T @ pose.rotation,
        )
        normal = pose.rotation[:, 2]
        return Pose(pose.position - self.offset * normal, pose.rotation @ self.basis)


@dataclass(frozen=True)
class ProfileGrip:
    """Register the projected part outline against image gradients near a YOLO seed."""

    side: int
    radius: float
    dz: float
    sphere: bool = False

    def outline(self, view, p, angles):
        if self.sphere:
            # Limb of the spherical envelope, including perspective.
            v = view.xyz - p
            d = np.linalg.norm(v)
            n = v / d
            u = np.cross(n, [0, 1, 0])
            u /= np.linalg.norm(u)
            a = np.linspace(0, 2 * np.pi, 64, endpoint=False)[:, None]
            ring = np.cos(a) * u + np.sin(a) * np.cross(n, u)
            r = self.radius
            return (p + n * r * r / d + ring * r * np.sqrt(1 - (r / d) ** 2))[
                None, :, :
            ]
        # Four straight sections of the top face, excluding rounded corners.
        t = np.linspace(-0.8 * self.radius, 0.8 * self.radius, 16)
        face = np.column_stack((t, np.full_like(t, self.radius), np.zeros_like(t)))
        edges = np.vstack([face @ rz(k * np.pi / 2).T for k in range(4)])
        return p + edges @ np.array([rz(a).T for a in angles])

    def __call__(self, view, expected):
        gray = cv.cvtColor(view.rgb, cv.COLOR_RGB2GRAY)
        gray = cv.GaussianBlur(gray, (5, 5), 1)
        gray = cv.createCLAHE(clipLimit=2.0).apply(gray)
        grad = cv.magnitude(
            cv.Sobel(gray, cv.CV_32F, 1, 0), cv.Sobel(gray, cv.CV_32F, 0, 1)
        )
        grad = np.minimum(grad, 120)
        p = expected.position.copy()
        p[2] += self.dz
        axis = expected.rotation @ turn(self.side).T
        yaw = np.arctan2(axis[1, 0], axis[0, 0])
        for step, sweep in [(0.0015, 45), (0.0004, 5)]:
            angles = (
                [yaw]
                if self.sphere
                else yaw + np.deg2rad(np.linspace(-sweep, sweep, 19))
            )
            offsets = np.indices((9, 9)).reshape(2, -1).T - 4
            shifts = np.c_[offsets * step, np.zeros(len(offsets))]
            points = self.outline(view, p, angles)
            xyz = points[:, None] + shifts[:, None, :]
            uv = view.project(xyz.reshape(-1, 3)).reshape(-1, 64, 2)
            # Pool along each edge rather than following individual highlights.
            field = cv.GaussianBlur(grad, (0, 0), 2.4 if sweep == 45 else 1.2)
            response = cv.remap(field, uv.astype("f"), None, cv.INTER_LINEAR)
            scores = response.mean(axis=1).reshape(len(angles), -1)
            # The prior constrains a partial contour near neighbouring parts.
            weighted = scores - np.sum((shifts * 1000) ** 2, axis=1) * (
                0.75 if self.sphere else 0.18
            )
            i, j = np.unravel_index(weighted.argmax(), scores.shape)
            p += shifts[j]
            yaw = angles[i]
        if scores[i, j] < 9:
            raise ValueError("weak part outline")
        return Pose([*p[:2], expected.position[2]], turn(self.side, yaw))


def corrected_goal(goal, tool, observed):
    # Invert the measured transform from fingers to the grasp frame. This
    # compensates rotation about the handle as well as off-centre pickup.
    delta = goal.rotation @ observed.rotation.T
    return Pose(
        goal.position + delta @ (tool.position - observed.position),
        delta @ tool.rotation,
    )


def residual(a, b):
    return (
        np.linalg.norm(a.position - b.position),
        np.linalg.norm(rotation_error(a.rotation, b.rotation)),
    )


@dataclass(frozen=True)
class Fixture:
    """Horizontal datum shared by a placement goal and its collision geometry."""

    markers: tuple
    height: float
    frames: tuple

    def displacement(self, before, after):
        seen = after.corners([])
        common = [j for j in self.markers if j in before.marks and j in seen]
        if not common:
            raise ValueError("missing fixture markers")

        def points(view):
            return view.xy(np.vstack([view.marks[j] for j in common]), self.height)

        a, b = points(before), points(after)
        u, v = a - a.mean(0), b - b.mean(0)
        angle = np.arctan2(np.sum(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]), np.sum(u * v))
        R = rz(angle)
        shift = b.mean(0) - R[:2, :2] @ a.mean(0)
        if np.max(np.linalg.norm(u @ R[:2, :2].T - v, axis=1)) > 0.002:
            raise ValueError("inconsistent fixture observations")
        return R, np.r_[shift, 0.0], angle


def transform_goals(goals, rotation, shift, angle):
    updated = {
        s: Pose(rotation @ p.position + shift, rotation @ p.rotation)
        for s, p in goals.items()
    }
    if abs(angle) > 0.18 or any(
        residual(p, updated[s])[0] > 0.03 for s, p in goals.items()
    ):
        raise ValueError("fixture moved")
    return updated
