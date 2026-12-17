import numpy as np
from metalbrew_playground.manipulation.planner import rz


def supply_slots(parts, origin, yaw):
    # A single-step exercise may already have moved a part to the middle.
    free = set(range(3))
    feed = {}
    to_local = rz(-yaw)[:2, :2]
    for j, p in parts.items():
        x, y = to_local @ (p - origin)
        if y < -0.13:
            slot = int(np.clip(round(x / 0.09) + 1, 0, 2))
            if slot in free:
                feed[j] = slot
                free.remove(slot)
    for j in sorted(parts.keys() - feed.keys()):
        feed[j] = free.pop()

    return feed


def nest_pose(origin, yaw, j, row):
    return origin + rz(yaw)[:2, :2] @ [(j - 1) * 0.09, row * 0.265], yaw


GEOMETRY = {
    "piece": [{"center": [0, 0, 0.77], "size": [0.036, 0.036, 0.04]}],
    "shoulder": 0.021,
    "station": [{"center": [0, 0, 0.745], "size": [0.346, 0.68, 0.01]}],
}
