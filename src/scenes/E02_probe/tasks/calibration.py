"""Sample validation, replay and candidate generation. All stored transforms are in metres."""

import cv2
import numpy as np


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

    prev = next((r for r in history if r["side"] == row["side"]), None)
    if prev and (
        prev.get("profile") != row.get("profile")
        or prev["shape"] != row["shape"]
        or not np.allclose(prev["K"], K)
    ):
        raise ValueError("Camera profile changed / 内参或分辨率改变，请新建批次")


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
    photos = rows[:16]
    views = []
    for row in photos:
        g, k = np.array(row["G"]), np.array(row["K"])
        tags = {int(t): np.array(p) for t, p in row["tags"].items()}
        views.append((g, k, tags))
    result = solve(
        views,
        [r["W"] for r in rows[16:]],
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
    rotations = [
        cv2.Rodrigues(g[:3, :3] @ views[0][0][:3, :3].T)[0].ravel()
        for j, (g, _, _) in enumerate(views)
        if (j + 1) % 4
    ]
    spread = np.linalg.svd(
        np.degrees(rotations - np.mean(rotations, axis=0)),
        compute_uv=False,
    )
    result["angular_rms_deg"] = (spread / np.sqrt(len(rotations))).tolist()
    mm, deg = (
        np.linalg.norm(X[:3, 3]) * 1000,
        np.degrees(np.linalg.norm(cv2.Rodrigues(X[:3, :3])[0])),
    )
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
    return {
        **{k: v for k, v in data.items() if k != "records"},
        "results": {"right": result},
    }
