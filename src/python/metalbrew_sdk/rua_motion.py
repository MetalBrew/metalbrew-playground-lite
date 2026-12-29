"""RUA joint planning from the bound robot's feedback and kinematics only."""

import math
from contextlib import nullcontext

import numpy as np

from .robot import joint_vector
from .trajectory import interpolate_samples


def targets(robot, joints, *, fk_only=False, partial=False):
    meta = robot.connect().metadata
    if (
        not isinstance(joints, dict)
        or not joints
        or not set(joints) <= set(robot.available_joints())
    ):
        raise ValueError("Use exact available joint names")
    if robot.backend.environment == "real" and not (fk_only or partial):
        pair = {"waist_roll_joint", "waist_pitch_joint"}
        if pair.intersection(joints) and not pair.issubset(joints):
            missing = (pair - joints.keys()).pop()
            raise ValueError(
                f"Coupled waist roll and pitch require both targets. Missing {missing}"
            )
    axes = [meta["joints"].index(name) for name in joints]
    for i, value in zip(axes, joints.values(), strict=True):
        if not isinstance(value, (float, int)) or not math.isfinite(value):
            raise ValueError(f"Expected finite radians for {meta['joints'][i]}")
        if not fk_only and not meta["lower"][i] <= value <= meta["upper"][i]:
            raise ValueError(
                f"Target outside joint limits: {meta['joints'][i]} = {value} rad, "
                f"range [{meta['lower'][i]}, {meta['upper'][i]}]"
            )
    return axes


def margins(meta, start, axes, path):
    path = np.asarray(path)
    names = meta["joints"]
    lo, hi = (np.asarray(meta[key])[axes] for key in ("lower", "upper"))
    margin = np.degrees(np.minimum(path - lo, hi - path).min(axis=0))
    delta = np.degrees(np.abs(path - start[axes]).max(axis=0))
    k = int(delta.argmax())
    return {
        "largest_joint": names[axes[k]],
        "max_delta_deg": round(float(delta[k]), 1),
        "near_limit_deg": {
            names[i]: round(float(m), 1)
            for i, m in zip(axes, margin, strict=True)
            if m < 8
        },
    }


def measure_pose(robot, joints=None, *, chain=None, start=None):
    if start is None:
        start = robot.angles()
    q = start.copy()
    if joints:
        q[targets(robot, joints, fk_only=True)] = list(joints.values())
    backend = robot.backend
    pose = backend.transport.posture(q).to_py()
    anchors = np.array(pose.pop("anchors"))
    axes = np.array(pose.pop("axes"))
    pose.update(margins(backend.metadata, start, list(range(len(q))), q[None, :]))
    if chain is not None:
        ids = {"left": robot.left, "right": robot.right}[chain].chain
        pose.update(
            angles=q[ids].tolist(),
            axes=axes[ids].tolist(),
            anchors=anchors[ids].tolist(),
        )
    points = pose["landmarks"]
    pose["arm_ratio"] = {}
    for side in ("left", "right"):
        ids = getattr(robot, side).axes
        # Smallest / largest singular value of the normalized 6D arm Jacobian.
        # A 30 cm lever arm puts angular and positional motion on comparable scales.
        end = np.array(points.get(side + "_tcp", points[side + "_wrist"]))
        linear = np.cross(axes[ids], end - anchors[ids]) / 0.30
        s = np.linalg.svd(np.c_[linear, axes[ids]], compute_uv=False)
        pose["arm_ratio"][side] = round(float(s[-1] / s[0]), 5)
    return pose


def gaze_plan(robot, target):
    if target not in ("left", "right", "between"):
        raise ValueError("Expected left, right or between")
    q = robot.angles()
    backend = robot.backend
    meta = backend.metadata
    names = ["head_yaw_joint", "head_pitch_joint"]
    if (
        not set(names) <= set(robot.available_joints())
        or "head" not in backend.transport.cameraInfo.to_py()
    ):
        raise ValueError("Requires a two-axis head and head camera")
    ids = [meta["joints"].index(name) for name in names]
    lo, hi = (np.asarray(meta[key])[ids] for key in ("lower", "upper"))
    fk = backend.transport.posture
    points = fk(q).to_py()["landmarks"]
    sides = ("left", "right") if target == "between" else (target,)
    point = np.mean(
        [points.get(s + "_tcp", points[s + "_wrist"]) for s in sides], axis=0
    )

    def residual(angles):
        q[ids] = angles
        pose = fk(q).to_py()
        ray = point - pose["eye"]
        return ray / max(1e-8, np.linalg.norm(ray)) - pose["view"]

    angles = q[ids]
    for _ in range(12):
        error = residual(angles)
        if np.linalg.norm(error) < 1e-4:
            break
        jac = np.array(
            [(residual(angles + step) - error) / 1e-4 for step in np.eye(2) * 1e-4]
        )
        update = np.linalg.solve(jac @ jac.T + 0.001 * np.eye(2), jac @ error)
        angles = np.clip(angles - np.clip(update, -0.6, 0.6), lo, hi)
    angle = 2 * math.degrees(math.asin(min(1, np.linalg.norm(residual(angles)) / 2)))
    return {
        "joints": dict(zip(names, angles.tolist(), strict=True)),
        "target_m": point.tolist(),
        "aim_error_deg": round(angle, 2),
    }


def keyframes(robot, frames, dry_run):
    if not isinstance(frames, list) or not 1 <= len(frames) <= 120:
        raise ValueError("Use 1–120 [seconds, joint dictionary] frames")
    ticks = [0]
    names = {}
    for frame in frames:
        if not isinstance(frame, list) or len(frame) != 2:
            raise ValueError("Expected [seconds, joint dictionary]")
        t, joints = frame
        if (
            not isinstance(t, (int, float))
            or not 0 < t <= 60
            or abs(round(t * 100) - t * 100) > 1e-7
            or round(t * 100) <= ticks[-1]
        ):
            raise ValueError("Use increasing times in 0.01 s steps up to 60 s")
        targets(robot, joints, partial=True)
        ticks.append(round(t * 100))
        names.update(joints)
    axes = targets(robot, names)
    backend = robot.backend
    if not dry_run:
        robot.prepare(joints=list(names) if backend.environment == "real" else None)
    with nullcontext() if dry_run else robot.session() as state:
        start = (
            joint_vector(backend.metadata["joints"], robot.read())
            if dry_run
            else state.q.copy()
        )
        if not np.isfinite(start[axes]).all():
            raise ValueError("Incomplete joint feedback")
        values = [start[axes]]
        for _, joints in frames:
            values.append(
                [joints.get(n, v) for n, v in zip(names, values[-1], strict=True)]
            )
        path = np.column_stack(
            [
                interpolate_samples(np.asarray(ticks), col, False)
                for col in np.array(values).T
            ]
        )
        backend.check_path(start, axes, path)
        duration = ticks[-1] / 100
        result = {
            "ok": True,
            "duration": duration,
            "joints": names,
            "posture": margins(backend.metadata, start, axes, path),
        }
        if not np.isfinite(start).all():
            result["warning"] = "Partial joint feedback. Only measured links checked."
        if dry_run:
            return result

        def sample(control):
            index = min(round((control.elapsed + control.dt) * 100), ticks[-1])
            control.target[axes] = path[index]

        robot.rua_command = {}
        robot.execute(duration, sample)
        robot.rua_command = {
            n: state.applied[:, i].tolist() for n, i in zip(names, axes, strict=True)
        }
        result["actual"] = dict(zip(names, state.q[axes].tolist(), strict=True))
        return result
