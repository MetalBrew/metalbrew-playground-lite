"""AprilTag and YOLO measurements in the table frame, in metres."""

import cv2 as cv
import numpy as np
from PIL import Image

from .planner import rz

N = 1152


class View:
    def __init__(self, rgb, position, rotation, focal):
        self.rgb = rgb
        self.xyz = np.asarray(position)
        self.rotation = np.asarray(rotation).reshape(3, 3)
        self.f = focal
        self.center = (np.array(rgb.shape[1::-1]) - 1) / 2

    def rays(self, uv):
        xy = (np.atleast_2d(uv) - self.center) / self.f
        return np.c_[xy, np.ones(len(xy))] @ self.rotation.T

    def xy(self, uv, z):
        ray = self.rays(uv)
        points = self.xyz[:2] + ray[:, :2] * ((z - self.xyz[2]) / ray[:, 2, None])
        return points[0] if np.ndim(uv) == 1 else points

    def project(self, xyz):
        p = (xyz - self.xyz) @ self.rotation
        return self.center + self.f * p[:, :2] / p[:, 2, None]

    def rectify(self, view, z):
        x, y, h, span = view
        plane = span * (h + 0.95 - z) / 0.95
        corners = np.array([[-1, 1], [1, 1], [1, -1], [-1, -1]]) * plane / 2 + [x, y]
        src = self.project(np.c_[corners, np.full(4, z)])
        dst = np.array([[0, 0], [N, 0], [N, N], [0, N]]) - 0.5
        transform = cv.getPerspectiveTransform(src.astype("f"), dst.astype("f"))
        return View(
            cv.warpPerspective(self.rgb, transform, (N, N)),
            [x, y, h + 0.95],
            np.diag([1, -1, -1]),
            N * 0.95 / span,
        )

    def corners(self, ids):
        gray = cv.cvtColor(self.rgb, cv.COLOR_RGB2GRAY)
        corners, indices, _ = DETECTOR.detectMarkers(gray)
        found = {}
        if indices is not None:
            for c, j in zip(corners, indices.flat):
                j = int(j)
                if j in found:
                    raise ValueError(f"duplicate Tag {j}")
                found[j] = edge_fit(gray, c[0])
        if missing := set(ids) - found.keys():
            raise ValueError(f"missing Tag {sorted(missing)}")
        self.marks = found
        return found

    def tags(self, z, ids=None):
        out = {}
        for j, c in self.corners(z if ids is None else ids).items():
            if j not in z:
                continue
            pts = self.xy(c, z[j])
            a = pts[1] + pts[2] - pts[0] - pts[3]
            if not 0.038 < np.linalg.norm(a) < 0.059:
                raise ValueError(f"Tag scale {j}")
            out[j] = (pts.mean(0), np.arctan2(a[1], a[0]))
        return out

    def preview(self, detections=(), plane=None, *, arrows=()):
        image = self.rgb.copy()
        for j, c in self.marks.items():
            cv.polylines(image, [np.int32(c)], True, (0, 242, 175), 2)
            cv.putText(
                image,
                str(j),
                tuple(np.int32(c[0] - [0, 5])),
                cv.FONT_HERSHEY_SIMPLEX,
                0.7,
                (0, 240, 180),
                2,
            )
        for k, xy, score in detections:
            p = tuple(np.int32(self.project(np.array([[*xy, plane]]))[0]))
            cv.circle(image, p, 29, (255, 210, 80), 2)
            cv.putText(
                image,
                f"{'ABX'[k]} {score:.2f}",
                p,
                cv.FONT_HERSHEY_SIMPLEX,
                0.55,
                (255, 235, 100),
                2,
            )
        for start, end in arrows:
            a, b = map(tuple, np.int32(self.project(np.array([start, end]))))
            cv.circle(image, a, 12, (65, 215, 255), 5, cv.LINE_AA)
            if np.linalg.norm(np.subtract(a, b)) > 20:
                cv.arrowedLine(
                    image, a, b, (255, 106, 56), 5, cv.LINE_AA, tipLength=0.12
                )
            cv.drawMarker(image, b, (255, 106, 56), cv.MARKER_CROSS, 42, 5, cv.LINE_AA)
        result = Image.fromarray(image)
        result.thumbnail((680, 680))
        return result


params = cv.aruco.DetectorParameters()
params.cornerRefinementMethod = cv.aruco.CORNER_REFINE_SUBPIX
params.minMarkerPerimeterRate = 0.012
params.adaptiveThreshWinSizeMax = 43
params.adaptiveThreshWinSizeStep = 4
DETECTOR = cv.aruco.ArucoDetector(
    cv.aruco.getPredefinedDictionary(cv.aruco.DICT_APRILTAG_16h5), params
)


def edge_fit(img, corners):
    # Fit each edge to the maximum gradient across the black/white border.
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


def calibrated_view(image, camera, calibration, wrist):
    # Local extrinsic corrections must follow a moving wrist. Convert MuJoCo's
    # camera basis to OpenCV (right, down, forward) before applying them.
    basis = np.reshape(camera[3:12], (3, 3)) * [1, -1, -1]
    position = camera[:3] + basis @ calibration.get("offset", [0, 0, 0])
    rotation = basis @ np.reshape(calibration.get("rotation", np.eye(3)), (3, 3))
    focal = calibration.get(
        "focal",
        len(image) / 2 / np.tan(np.deg2rad(camera[12]) / 2)
        if wrist
        else image.shape[1] * 2.02 / 0.0045 / 1280,
    )
    view = View(image, position, rotation, np.asarray(focal, dtype=float))
    if "center" in calibration:
        view.center = np.asarray(calibration["center"], dtype=float)
    if "distortion" in calibration:
        fx, fy = np.broadcast_to(view.f, (2,))
        cx, cy = view.center
        K = np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1]])
        view.rgb = cv.undistort(
            image, K, np.asarray(calibration["distortion"], dtype=float)
        )
    return view


def yolo_input(image, *, dish=False):
    inp = (
        cv.resize(image.rgb, (320, 320), interpolation=cv.INTER_AREA)
        .transpose(2, 0, 1)
        .astype("f")
        / 255
    )
    # Meter the dish separately from the bright table and reflective bins.
    if dish:
        gain = np.clip(
            0.52 / max(0.01, float(np.mean(inp[:, 65:255, 100:136]))), 1.0, 3.2
        )
        inp = np.minimum(inp * float(gain), 1.0)
    return inp


def decode_parts(image, outputs, z, *, dish=False):
    det = []
    for flip, raw in enumerate(outputs):
        for idx in np.argsort(-raw[4:].max(axis=0)):
            row = raw[:, idx]
            score = float(max(row[4:]))
            if score < 0.5:
                break
            label = int(np.argmax(row[4:]))
            center = row[:2] * N / 320 - 0.5
            if flip:
                center[1] = N - 1 - center[1]
            xy = image.xy(center, z)
            if dish and (not 0.168 < xy[0] < 0.298 or abs(xy[1]) > 0.227):
                continue
            if any(np.linalg.norm(xy - p) < 0.028 for _, p, _ in det):
                continue
            det.append((label, xy, score))
    return det


def frame(marks, lo, hi, x, length):
    a, b = marks[lo][0], marks[hi][0]
    dx, dy = b - a
    if abs(np.linalg.norm(b - a) - length) > 0.003:
        raise ValueError("inconsistent datum")
    angle = np.arctan2(-dx, dy)
    return (a + b) / 2 - rz(angle)[:2, 0] * x, angle
