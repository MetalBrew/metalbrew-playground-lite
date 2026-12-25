"""Estimate a tag in the base frame from a depth plane or a known-size square."""

import cv2 as cv
import numpy as np

from ..geometry import Pose


def pixels(frame, family):
    code = getattr(cv.aruco, "DICT_APRILTAG_" + family, None)
    if code is None:
        raise ValueError("Invalid AprilTag family")
    params = cv.aruco.DetectorParameters()
    params.minMarkerPerimeterRate = 0.012
    params.adaptiveThreshWinSizeMax = 43
    params.adaptiveThreshWinSizeStep = 4
    params.cornerRefinementMethod = cv.aruco.CORNER_REFINE_SUBPIX
    detector = cv.aruco.ArucoDetector(cv.aruco.getPredefinedDictionary(code), params)
    gray = cv.cvtColor(frame.rgb, cv.COLOR_RGB2GRAY)
    corners, ids, _ = detector.detectMarkers(gray)
    found = {}
    for marker, index in zip(corners, ids.flat if ids is not None else ()):
        key = int(index)
        if key in found:
            raise ValueError(f"Duplicate tag {key}")
        found[key] = edge_fit(gray, marker[0])
    return found


def detect(frame, size, family):
    if frame.rotation is None or frame.focal is None:
        raise ValueError("Use tag_pixels for uncalibrated RGB")
    if not 0 < size < np.inf:
        raise ValueError("Invalid AprilTag size")
    found = {}
    for key, points in pixels(frame, family).items():
        if frame.depth is None:
            square = (
                size
                / 2
                * np.array([[-1, 1, 0], [1, 1, 0], [1, -1, 0], [-1, -1, 0]], float)
            )
            ok, r, t = cv.solvePnP(
                square, points, frame.K, None, flags=cv.SOLVEPNP_IPPE_SQUARE
            )
            if ok and t[2, 0] > 0:
                found[key] = Pose.from_rotation(
                    frame.position + frame.rotation @ t.ravel(),
                    frame.rotation @ cv.Rodrigues(r)[0],
                )
            continue
        center = points.mean(0)
        uv = (
            np.rint(
                center + (points - center) * np.linspace(0.2, 0.75, 6)[:, None, None]
            )
            .reshape(-1, 2)
            .astype(int)
        )
        cloud = frame.deproject(uv)
        cloud = cloud[np.isfinite(cloud).all(axis=1)]
        if len(cloud) < 3:
            continue
        mean = cloud.mean(0)
        _, values, axes = np.linalg.svd(cloud - mean, full_matrices=False)
        if values[1] <= np.finfo(float).eps * values[0]:
            continue
        normal = axes[-1]
        rays = frame.rays(points)
        denominator = rays @ normal
        distance = (mean - frame.position) @ normal
        if np.any(denominator * distance <= 0):
            continue
        corners3 = frame.position + rays * (distance / denominator)[:, None]
        a, b, c, d = corners3
        x = (b + c - a - d) / 2
        y = (a + b - c - d) / 2
        x /= np.linalg.norm(x)
        z = np.cross(x, y)
        z /= np.linalg.norm(z)
        found[key] = Pose.from_rotation(
            corners3.mean(0), np.column_stack((x, np.cross(z, x), z))
        )
    return found


def edge_fit(img, corners):
    points = corners.astype(float)
    lines = []
    for p, q in zip(points, np.roll(points, -1, axis=0)):
        v = q - p
        n = np.array([-v[1], v[0]]) / np.linalg.norm(v)
        mid = p + np.linspace(0.13, 0.87, 48)[:, None] * v
        offsets = np.linspace(-2.6, 2.6, 27)
        xy = mid[:, None, :] + offsets[:, None] * n
        profiles = cv.remap(img, xy.astype("f"), None, cv.INTER_LINEAR).astype(float)
        grad = profiles[:, :-1] - profiles[:, 1:]
        weights = np.clip(grad, 0, None) ** 1.2
        dist = (
            weights @ ((offsets[:-1] + offsets[1:]) / 2) / np.maximum(1, weights.sum(1))
        )
        uv = mid + dist[:, None] * n
        center = uv.mean(0)
        normal = np.linalg.svd(uv - center, full_matrices=False)[2][1]
        lines.append([*normal, center @ normal])
    lines = np.array(lines)
    A = np.stack((np.roll(lines, 1, axis=0), lines), axis=1)
    return np.linalg.solve(A[:, :, :2], A[:, :, 2:])[:, :, 0]
