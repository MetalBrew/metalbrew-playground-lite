import numpy as np
from metalbrew_playground.manipulation.planner import rz


def pickup_height(x):
    return 0.774 + max(0.0, (0.223 - x) * 0.35, (x - 0.232) * 0.114)


def needs_handoff(part, baskets):
    k, p, _ = part
    return np.sign(baskets[k][0][1]) * p[1] < -0.055


def pickup_rank(i, parts, baskets, counts):
    k, xy, _ = parts[i]
    blocked = sum(
        abs(p[1] - xy[1]) < 0.029 and 0.02 < np.linalg.norm(p - xy) < 0.058
        for _, p, _ in parts
    )
    return blocked, counts[k], needs_handoff(parts[i], baskets), abs(xy[1])


def pickup_candidates(parts, baskets, counts):
    final_pair = min(counts) == 2
    candidates = [
        i
        for i, (k, p, _) in enumerate(parts)
        if k < 2
        and 0.19 < p[0] < 0.27
        and abs(p[1]) < 0.215
        and (counts[k] < 2 or final_pair)
    ]
    if not candidates:
        raise ValueError("no free pickup")
    if final_pair:
        candidates = [i for i in candidates if needs_handoff(parts[i], baskets)] or candidates

    return sorted(candidates, key=lambda i: pickup_rank(i, parts, baskets, counts))


def handoff_point(parts, s):
    def gap(y):
        return min(abs(y - p[1]) for _, p, _ in parts)

    y = max(
        np.linspace(-0.048, 0.048, 25),
        key=lambda y: min(0.055, gap(y)) - 0.25 * abs(y - (2 * s - 1) * 0.035),
    )
    if gap(y) < 0.036:
        raise ValueError("no handoff space")

    return [0.228, y]


def drop_point(basket, count):
    center, yaw = basket
    return center + rz(yaw)[:2, 1] * ((count - 1) * 0.044 * np.sign(center[1]))


def inferred_counts(parts):
    counts = [3 - sum(label == k for label, _, _ in parts) for k in (0, 1)]
    if any(n < 0 or n > 2 for n in counts):
        raise ValueError("check dish")
    return counts


GEOMETRY = {
    "basket": [
        {"center": [0, 0, 0.936], "margin": 0.002, "size": [0.068, 0.155, 0.052]},
        {"center": [0.09, 0, 0.887], "size": [0.18, 0.167, 0.092]},
        {"center": [-0.003, 0, 0.823], "size": [0.09, 0.152, 0.045]},
    ],
    "clutter": [{"center": [0, 0, 0.77], "size": [0.038, 0.038, 0.028]}],
    "fixed": [
        {
            "center": [0.149, 0, 0.773],
            "id": "rim",
            "margin": 0.001,
            "size": [0.01, 0.474, 0.054],
        }
    ],
    "piece": [{"center": [0, 0, 0.771], "radius": 0.018}],
    "shoulder": 0.021,
    "plate": [{"center": [0, 0, -0.00225], "size": [0.036, 0.036, 0.004]}],
}
