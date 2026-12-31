"""Sample validation, replay and candidate generation. All stored transforms are in metres."""

import cv2
import numpy as np


def delta(a, b):
    rel = np.linalg.inv(a) @ b
    return np.linalg.norm(rel[:3, 3]) * 1000, np.degrees(
        np.linalg.norm(cv2.Rodrigues(rel[:3, :3])[0])
    )


def validate_photo(row, history):
    h, w = row["shape"]
    K = np.array(row["K"])
    if not np.isfinite(K).all() or min(K[0, 0], K[1, 1]) <= 0:
        raise ValueError("Invalid camera matrix")
    for corners in row["tags"].values():
        p = np.array(corners, np.float32)
        lengths = np.linalg.norm(p - np.roll(p, 1, axis=0), axis=1)
        if (
            not np.isfinite(p).all()
            or np.any(p < 8)
            or np.any(p > [w - 9, h - 9])
            or min(lengths) < 24
            or not cv2.isContourConvex(p)
            or max(lengths) > 3 * min(lengths)
        ):
            raise ValueError(
                "Move closer and centre the entire black border / 靠近并完整显示黑框，减小倾角"
            )

    def relative(r):
        return np.linalg.inv(r.get("fixed", np.eye(4))) @ r["G"]

    for prev in history:
        if "G" not in prev or prev["side"] != row["side"]:
            continue
        if (
            prev.get("profile") != row.get("profile")
            or prev["shape"] != row["shape"]
            or not np.allclose(prev["K"], K)
        ):
            raise ValueError("Camera profile changed / 内参或分辨率改变，请新建批次")
        if "sequence" in row and prev["sequence"] == row["sequence"]:
            raise ValueError("Duplicate frame / 相机帧重复")
        mm, deg = delta(relative(prev), relative(row))
        if mm < 4 and deg < 1.5:
            raise ValueError("Duplicate viewpoint / 请换一个角度或距离")
        old = np.linalg.inv(prev["W"]) @ prev["G"]
        new = np.linalg.inv(row["W"]) @ row["G"]
        shift, turn = delta(old, new)
        if shift > 2 or turn > 0.4:
            raise ValueError("Check wrist FK and camera sync / 检查腕部反馈和图像同步")


def evaluate(data, solve):
    rows = data["records"]
    if not data["scene"].startswith("E02"):
        raise ValueError("Wrong routine")
    dims = data["mm"]
    if (
        len(rows) != 37
        or [r.get("seat") for r in rows[16:]] != list(range(21))
        or any("G" not in r for r in rows[:16])
    ):
        raise ValueError("Incomplete batch / 请先完成所有采集")
    results = {}
    for side in ["right"]:
        photos = [r for r in rows if r["side"] == side and "G" in r]
        views = []
        for row in photos:
            g, k = np.array(row["G"]), np.array(row["K"])
            tags = {int(t): np.array(p) for t, p in row["tags"].items()}
            views.append((g, k, tags))
        result = solve(
            views,
            [r["W"] for r in rows if "seat" in r],
            edge=dims[0] * 0.001,
            pitch=dims[1:3],
            seat_z=(dims[3] / np.sqrt(2) - dims[4] / 2) * 0.001,
        )
        X = np.array(result["nominal_from_optical"])
        nominal = np.linalg.inv(photos[0]["W"]) @ photos[0]["G"]
        result["wrist_from_optical"] = (nominal @ X).tolist()
        result["profile"] = photos[0].get("profile")
        result["K"] = photos[0]["K"]
        result["shape"] = photos[0]["shape"]
        # Two independent angular directions must contribute to the training images.
        rotations = [
            cv2.Rodrigues(g[:3, :3] @ views[0][0][:3, :3].T)[0].ravel()
            for j, (g, _, _) in enumerate(views)
            if (j + 1) % 4
        ]
        spread = np.linalg.svd(
            np.degrees(rotations) - np.mean(np.degrees(rotations), axis=0),
            compute_uv=False,
        )
        result["angular_rms_deg"] = (spread / np.sqrt(len(rotations))).tolist()
        mm, deg = delta(np.eye(4), X)
        result["change_mm_deg"] = [float(mm), float(deg)]
        before, after = result["test_before_px"], result["test_after_px"]
        checks = {
            "angular_diversity": result["angular_rms_deg"][1] >= 3,
            "mount_range": bool(mm < 30 and deg < 10),
            "pixels": after[1] < 2 and result["train_px"][1] < 2,
        }
        checks.update(
            pivot=max(result["pivot_mm"]) <= 0.8,
            registration=max(result["fit_mm"]) <= 1,
            repeatability=max(result["repeat_mm"]) <= 1.5,
            touch=max(result["touch_test_mm"]) <= 1.5,
            vision=max(result["vision_test_mm"]) <= 2,
        )
        result["checks"] = checks
        improved = after[1] < before[1] * 0.9 and after[0] < before[0]
        improved &= max(result["vision_test_mm"]) < max(result["vision_before_mm"])
        result["decision"] = (
            "repeat" if not all(checks.values()) else "verify" if improved else "retain"
        )
        results[side] = result
    return {**{k: v for k, v in data.items() if k != "records"}, "results": results}


def corrected_frame(frame, candidate, side, device, profile):
    """Use on a fresh, once-rectified frame after independent confirmation."""
    from copy import copy

    r = candidate["results"][side]
    if (
        candidate["mode"] != "REAL"
        or candidate["device"] != device
        or r["decision"] != "verify"
        or not profile
        or profile != r["profile"]
        or frame.camera != side + "_wrist_camera"
        or frame.sync != "current-state-estimate"
        or list(frame.rgb.shape[:2]) != r["shape"]
        or not np.allclose(frame.K, r["K"])
        or getattr(frame, "extrinsics_corrected", False)
    ):
        raise ValueError("Unverified, already corrected or mismatched frame")
    x = np.array(r["nominal_from_optical"])
    f = copy(frame)
    f.position = frame.position + frame.rotation @ x[:3, 3]
    f.rotation = frame.rotation @ x[:3, :3]
    f.extrinsics_corrected = True
    return f
