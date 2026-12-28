"""Local image measurements for the two browser SDK kernels."""

import json

import numpy as np

from ..browser import ensure_package, wait
from ..geometry import Pose, rotation_vector
from .frame import opencv


def mesh_arrays(mesh):
    vertices = np.asarray(mesh["vertices"], dtype=np.float32)
    triangles = np.asarray(mesh["triangles"])
    if (
        any(
            a.ndim != 2 or a.shape[1] != 3 or not 0 < len(a) <= 500_000
            for a in (vertices, triangles)
        )
        or not np.isfinite(vertices).all()
        or triangles.dtype.kind not in "iu"
        or triangles.min() < 0
        or triangles.max() >= len(vertices)
    ):
        raise ValueError("Expected finite XYZ vertices and zero-based triangle indices")
    return vertices.ravel(), triangles.astype(np.uint32).ravel()


def compute_model(op, model, image, width, height, params):
    from rua_cad import compute

    if isinstance(model, dict) and "id" in model and "vertices" not in model:
        model = model["id"]
    buffers = ()
    if isinstance(model, dict):
        buffers = mesh_arrays(model)
        model = None
    elif not isinstance(model, str):
        raise TypeError("Expected a model ID or triangle mesh")
    return wait(compute, op, model, image, width, height, params, *buffers).to_py()


def project_model(op, frame, model, pose):
    if frame.rotation is None or frame.focal is None:
        raise ValueError("Camera calibration required")
    local = Pose.from_rotation(
        frame.rotation.T @ (pose.position - frame.position),
        frame.rotation.T @ pose.rotation,
    )
    if local.position[2] <= 0:
        raise ValueError("Pose behind camera")
    params = np.r_[
        frame.focal, frame.principal, local.position, local.quaternion
    ].tolist()
    gray = None
    if op == "fit":
        gray = (
            (frame.rgb @ np.array([0.299, 0.587, 0.114], np.float32))
            .round()
            .astype(np.uint8)
            .ravel()
        )
    return compute_model(op, model, gray, *frame.rgb.shape[1::-1], params)


def instance_mask(frame, mask):
    m = np.asarray(mask, bool)
    if m.shape != frame.rgb.shape[:2] or not m.any():
        raise ValueError("Expected nonempty same-frame mask")
    return m


def intersections(views):
    centers = np.array([f.position for f, _ in views], float)
    rays = np.stack([f.rays(uv) for f, uv in views], axis=1)
    rays /= np.linalg.norm(rays, axis=2, keepdims=True)
    projectors = np.eye(3) - rays[..., :, None] * rays[..., None, :]
    values, axes = np.linalg.eigh(projectors.sum(axis=1))
    valid = values[:, 0] > np.finfo(float).eps * values[:, -1]
    indices = np.flatnonzero(valid)
    rhs = (projectors[indices] @ centers[..., None]).sum(axis=1)
    basis = axes[indices]
    xyz = (basis @ ((basis.swapaxes(1, 2) @ rhs) / values[indices, :, None]))[..., 0]
    forward = np.array([f.rotation[:, 2] for f, _ in views])
    visible = np.all(np.sum((xyz[:, None] - centers) * forward, axis=2) > 0, axis=1)
    indices = indices[visible]
    xyz = xyz[visible]
    errors = np.stack(
        [
            np.linalg.norm(f.project(xyz) - np.atleast_2d(uv)[indices], axis=1)
            for f, uv in views
        ],
        axis=1,
    )
    metric = np.linalg.norm(np.cross(xyz[:, None] - centers, rays[indices]), axis=2)
    condition = np.sqrt(values[indices, -1] / values[indices, 0])
    for i, pos, px, m, cond in zip(indices, xyz, errors, metric, condition):
        yield (
            i,
            {"position": pos, "error_px": px, "error_m": m, "condition": float(cond)},
        )


class Vision:
    def models(self):
        """Authorized model types, independent of observed instances."""
        from rua_cad import catalog

        return json.loads(wait(catalog, None))

    def model(self, name, *, scale=1.0):
        """An ID returns a fit handle. Source paths are available in the Notebook kernel only."""
        from rua_cad import catalog, geometry

        if "." not in str(name):
            if scale != 1 or not name:
                raise ValueError("Configure scale on the declared model")
            return json.loads(wait(catalog, name))
        if not np.isfinite(scale) or scale <= 0:
            raise ValueError("Expected positive metres per unit")
        mesh = json.loads(wait(geometry, str(name)))
        if scale != 1:
            mesh["vertices"] = (np.asarray(mesh["vertices"]) * scale).tolist()
        return mesh

    def resolve_model(self, model):
        return self.model(model) if isinstance(model, str) and "." in model else model

    def estimate(self, model, *views, initial=None):
        """Estimate one static CAD pose from calibrated (frame, mask) pairs in base metres."""
        if not 1 <= len(views) <= 8:
            raise ValueError("Supply one to eight (frame, mask) pairs")
        side = 96
        offsets = np.arange(side) - (side - 1) / 2
        patches = np.empty((len(views), side, side), np.float32)
        params = []
        for patch, (f, mask) in zip(patches, views):
            if f.rotation is None or f.focal is None or f.position is None:
                raise ValueError("Camera calibration required")
            m = instance_mask(f, mask)
            x = np.flatnonzero(m.any(axis=0))
            y = np.flatnonzero(m.any(axis=1))
            center = np.array([x[0] + x[-1], y[0] + y[-1]]) / 2
            extent = np.array([x[-1] - x[0], y[-1] - y[0]]) + 1
            scale = 1.5 * extent.max() / side
            u, v = np.rint(center[:, None] + offsets * scale).astype(int)
            h, w = m.shape
            pixels = np.ix_(v.clip(0, h - 1), u.clip(0, w - 1))
            patch.fill(-1)
            if f.depth is not None:
                z = f.depth[pixels]
                np.copyto(patch, z, where=np.isfinite(z) & (z > 0))
            patch[~m[pixels]] = 0
            patch[(v < 0) | (v >= h)] = np.nan
            patch[:, (u < 0) | (u >= w)] = np.nan
            camera = Pose.from_rotation(f.position, f.rotation)
            principal = (f.principal - center) / scale + (side - 1) / 2
            params.extend(
                np.r_[
                    f.focal / scale,
                    principal,
                    extent / scale,
                    camera.position,
                    camera.quaternion,
                ].tolist()
            )
        if initial is not None:
            params.extend(np.r_[initial.position, initial.quaternion].tolist())
        result = compute_model(
            "estimate", self.resolve_model(model), patches.ravel(), side, side, params
        )
        row = result["pose"]
        result["pose"] = Pose(row[:3], row[3:])
        result["frames"] = [f.frame_id for f, _ in views]
        return result

    def pose(self, cam, model, position, quaternion):
        """Local Edge-ICP refinement in base metres. Validate in an independent view."""
        f = self.frame(cam)
        seed = Pose(position, quaternion)
        row = project_model("fit", f, self.resolve_model(model), seed)
        local = Pose(row[:3], row[3:7])
        result = Pose.from_rotation(
            f.position + f.rotation @ local.position, f.rotation @ local.rotation
        )
        return {
            "pose": result,
            "frame": f.frame_id,
            "converged": row[9],
            "residual_px": row[7],
            "inlier_ratio": row[8],
            "shift_m": float(np.linalg.norm(result.position - seed.position)),
        }

    def outline(self, cam, model, pose, *, mask=None, show=False):
        """Compare projected silhouette with real edges or a supplied instance mask."""
        cv = opencv()
        f = self.frame(cam)
        area = np.asarray(
            project_model("outline", f, self.resolve_model(model), pose), np.uint8
        ).reshape(f.rgb.shape[:2])
        if not area.any():
            raise ValueError("Model outside image")
        kernel = np.ones((3, 3), np.uint8)
        border = area != cv.erode(area, kernel, borderValue=0)
        result = {
            "frame": f.frame_id,
            "mask": area.astype(bool),
            "clipped": bool(area[[0, -1]].any() or area[:, [0, -1]].any()),
        }
        if mask is None:
            edges = cv.Canny(cv.cvtColor(f.rgb, cv.COLOR_RGB2GRAY), 50, 150) > 0
        else:
            m = instance_mask(f, mask)
            result["iou"] = float(np.sum(m & area) / np.sum(m | area))
            edges = m != cv.erode(m.astype(np.uint8), kernel, borderValue=0)
        if edges.any():
            d = cv.distanceTransform((~edges).astype(np.uint8), cv.DIST_L2, 5)[border]
            result.update(
                median_px=float(np.median(d)), p90_px=float(np.percentile(d, 90))
            )
        if show:
            ensure_package("PIL")
            from PIL import Image

            image = f.rgb.copy()
            image[cv.dilate(border.astype(np.uint8), kernel) > 0] = [0, 255, 130]
            self.display(Image.fromarray(image))
        return result

    def segment(self, cam, *, at=None, box=None, exclude=()):
        """SlimSAM prompts in original frame pixels. Returns (frame, boolean mask)."""
        from rua_cad import compute

        f = self.frame(cam)
        points = []
        if box is not None:
            x, y, w, h = box
            f.crop(box)
            points.extend([x, y, 2, x + w - 1, y + h - 1, 3])
        if at is not None:
            for x, y in np.atleast_2d(at):
                points.extend([x, y, 1])
        if not points:
            raise ValueError("Supply a foreground point or box")
        for x, y in np.asarray(exclude).reshape(-1, 2):
            points.extend([x, y, 0])
        mask = wait(
            compute,
            "segment",
            None,
            f.rgb.ravel(),
            *f.rgb.shape[1::-1],
            np.asarray(points, float).tolist(),
        ).to_py()
        return f, np.asarray(mask, bool).reshape(f.rgb.shape[:2])

    def on_plane(self, pixels, landmarks, uv):
        """Map image pixels to base XY from four or more corresponding planar landmarks."""
        cv = opencv()
        pixels, points = np.asarray(pixels, float), np.asarray(landmarks, float)
        if (
            pixels.shape != points.shape
            or pixels.ndim != 2
            or pixels.shape[1] != 2
            or len(pixels) < 4
        ):
            raise ValueError("Supply at least four pixel and plane XY pairs")
        H, _ = cv.findHomography(points, pixels, cv.RANSAC)
        if H is None:
            raise ValueError("Degenerate plane landmarks")
        p = np.atleast_2d(uv)
        rays = np.linalg.solve(H, np.c_[p, np.ones(len(p))].T).T
        result = rays[:, :2] / rays[:, 2:]
        return result[0] if np.ndim(uv) == 1 else result

    def triangulate(self, *views):
        """Each view is a (frame, (x,y)) observation of one stationary point."""
        if len(views) < 2 or any(
            np.shape(uv) != (2,) or not np.isfinite(uv).all() for _, uv in views
        ):
            raise ValueError(
                "Supply a finite pixel pair for each of at least two views"
            )
        result = next(intersections(views), None)
        if result is None:
            raise ValueError("Degenerate views")
        return result[1]

    def match(self, first, second, *, mask=None, other_mask=None, max_error=np.inf):
        """Match RGB features, adding 3D only for distinct calibrated viewpoints."""
        cv = opencv()
        detector = cv.SIFT_create(nfeatures=1600)

        def features(f, m):
            if m is not None and np.shape(m) != f.rgb.shape[:2]:
                raise ValueError("Mask must match frame")
            rgb = f.rgb
            if m is None:
                return detector.detectAndCompute(
                    cv.cvtColor(rgb, cv.COLOR_RGB2GRAY), None
                )
            m = np.asarray(m, np.uint8)
            x, y, w, h = cv.boundingRect(m)
            if not w:
                return (), None
            left, top = max(0, x - 16), max(0, y - 16)
            roi = np.s_[top : y + h + 16, left : x + w + 16]
            points, descriptors = detector.detectAndCompute(
                cv.cvtColor(rgb[roi], cv.COLOR_RGB2GRAY), m[roi]
            )
            for point in points:
                u, v = point.pt
                point.pt = (u + left, v + top)
            return points, descriptors

        a, x = features(first, mask)
        if x is None:
            return []
        b, y = features(second, other_mask)
        if y is None:
            return []
        spatial = (
            first.rotation is not None
            and second.rotation is not None
            and first.focal is not None
            and second.focal is not None
            and not np.allclose(first.position, second.position)
        )
        if not spatial:
            if len(y) < 2:
                return []
            hits = [
                hit
                for hit, other in cv.BFMatcher().knnMatch(x, y, k=2)
                if hit.distance < 0.75 * other.distance
            ]
            return [
                {
                    "pixels": (a[hit.queryIdx].pt, b[hit.trainIdx].pt),
                    "distance": hit.distance,
                }
                for hit in sorted(hits, key=lambda hit: hit.distance)
            ]
        hits = cv.BFMatcher(crossCheck=True).match(x, y)
        if not hits:
            return []
        u = [a[hit.queryIdx].pt for hit in hits]
        v = [b[hit.trainIdx].pt for hit in hits]
        pairs = [
            dict(item, pixels=(u[i], v[i]), distance=hits[i].distance)
            for i, item in intersections(((first, u), (second, v)))
            if max(item["error_px"]) <= max_error
        ]
        return sorted(pairs, key=lambda row: (max(row["error_px"]), row["distance"]))

    def locate(self, points, *views, initial=None):
        """Fit one rigid pose to corresponding local landmarks in one or several frames."""
        p = np.ascontiguousarray(points, dtype=float)
        if (
            not views
            or p.ndim != 2
            or p.shape[1] != 3
            or len(p) < 4
            or not np.isfinite(p).all()
        ):
            raise ValueError("Expected four or more local XYZ points and observations")
        data = []
        for f, xy in views:
            uv = np.ascontiguousarray(xy, dtype=float)
            if (
                f.rotation is None
                or f.position is None
                or f.focal is None
                or uv.shape != (len(p), 2)
                or not np.isfinite(uv).all()
            ):
                raise ValueError("Expected calibrated frames and corresponding pixels")
            data.append((f, uv))
        origins = np.array([f.position for f, _ in data])[:, None]
        rotations = np.stack([f.rotation for f, _ in data])
        focals = np.array([f.focal for f, _ in data])[:, None, None]
        pixels = np.stack([uv - f.principal for f, uv in data])

        def project(pose):
            rotated = p @ pose.rotation.T
            xyz = (rotated + pose.position - origins) @ rotations
            if np.any(xyz[..., 2] <= 0):
                return np.inf, None
            scale = focals / xyz[..., 2:]
            xy = xyz[..., :2] / xyz[..., 2:]
            errors = xy * focals - pixels
            loss = np.sqrt(3.0**2 + np.sum(errors**2, axis=-1))
            return loss.sum(), (rotated, scale, xy, errors, loss)

        cost, state = np.inf, None
        if initial is not None:
            pose = initial
            cost, state = project(pose)
        else:
            cv = opencv()
            for f, uv in data:
                ok, r, t = cv.solvePnP(p, uv, f.K, None, flags=cv.SOLVEPNP_SQPNP)
                if ok:
                    trial = Pose.from_rotation(
                        f.position + f.rotation @ t.ravel(),
                        f.rotation @ cv.Rodrigues(r)[0],
                    )
                    score, update = project(trial)
                    if score < cost:
                        pose, cost, state = trial, score, update
        if state is None:
            raise ValueError("No pose in front of all cameras")

        axes = rotations.transpose(0, 2, 1)[:, None]
        for _ in range(15):
            rotated, scale, xy, errors, loss = state
            weight = 1 / np.sqrt(loss[..., None])
            gradient = axes[:, :, :2] - xy[..., None] * axes[:, :, 2:]
            gradient *= (scale * weight)[..., None]
            J = np.concatenate(
                (gradient, np.cross(rotated[:, None], gradient)), axis=-1
            )
            delta, _, rank, _ = np.linalg.lstsq(
                J.reshape(-1, 6), -(errors * weight).ravel(), rcond=None
            )
            if rank < 6:
                raise ValueError("Degenerate landmarks")
            if np.linalg.norm(delta) < 1e-9:
                break
            trial = Pose.from_rotation(
                pose.position + delta[:3], rotation_vector(delta[3:]) @ pose.rotation
            )
            score, update = project(trial)
            if score >= cost:
                break
            pose, cost, state = trial, score, update
        return {
            "pose": pose,
            "error_px": np.linalg.norm(state[3], axis=2),
            "frames": [f.frame_id for f, _ in data],
        }

    def remember(self, name, model, measurement):
        """Record a measured instance in this kernel. No automatic association or tracking."""
        if not isinstance(name, str) or not name or not isinstance(model, str):
            raise ValueError("Expected instance name and model ID")
        pose = measurement["pose"]
        record = {
            "model": model,
            "pose": Pose(pose.position, pose.quaternion),
            "frames": measurement.get("frames", [measurement.get("frame")]),
            "converged": measurement.get("converged"),
        }
        self.objects.setdefault(name, []).append(record)
        return record
