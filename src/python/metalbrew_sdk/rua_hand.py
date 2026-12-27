"""Wuji Hand 2 posture primitives and read-only queries against the mounted model."""

import numpy as np

from .arm import Hand


_STRAIGHT = (0, 0, 0, 0)
_REST = [
    (0.16, 0, 0.25, 0.14),
    (0.2, 0, 0.33, 0.18),
    (0.24, 0, 0.39, 0.22),
    (0.28, 0, 0.45, 0.25),
]
_CLOSED = [
    (1.47, -0.141, 1.179, 1),
    (1.453, -0.053, 1.176, 1.001),
    (1.47, -0.008, 1.246, 1.024),
    (1.47, 0.06, 1.145, 0.986),
]
_SHAPES = {
    "open": [(-0.12, -0.15, 0, 0), *[(0, a, 0, 0) for a in (-0.08, -0.02, 0.03, 0.1)]],
    "relax": [(0.15, -0.18, 0.24, 0.12), *_REST],
    "pinch": [(0.102, -0.381, 1.57, 0.112), (0.659, -0.088, 1.284, 1.397), *_REST[1:]],
    "tripod": [
        (0.482, -0.495, 1.57, -0.247),
        (0.339, -0.51, 1.891, 0.377),
        (0.654, -0.098, 1.486, 0.904),
        *_REST[2:],
    ],
    "lateral": [
        (0.357, -0.067, 0.593, 0.622),
        (0.656, 0.059, 1.614, 1.024),
        *_REST[1:],
    ],
    "wrap": [
        (0.703, -1.237, 1, 0.473),
        (1.186, -0.171, 0.978, 0.801),
        *[(1.2, a, 0.98, 0.8) for a in (-0.02, 0.01, 0.08)],
    ],
    "sphere": [
        (0.64, -0.77, 0.75, 0.31),
        *[(0.74, a, 0.87, 0.56) for a in (-0.3, -0.06, 0.1, 0.29)],
    ],
    "hook": [
        (0, -0.23, 0.2, 0.12),
        *[(0.23, a, 1.57, 1.14) for a in (-0.11, -0.04, 0, 0.04)],
    ],
    "point": [(0.34, -0.71, 0.61, 0.35), _STRAIGHT, *_CLOSED[1:]],
    "fist": [(0.576, -1.383, 1.116, 0.642), *_CLOSED],
}


def _unit(value, low=0):
    if not low <= value <= 1:
        raise ValueError(f"Expected a value from {low} to 1")
    return value


def _shape(name, amount, spread, fingers):
    if name not in _SHAPES:
        raise ValueError("Choose " + ", ".join(_SHAPES))
    q = np.array(_SHAPES[name], float) * _unit(amount)
    q[1:, 1] += _unit(spread, -1) * np.array([-0.35, -0.1, 0.1, 0.35])
    for finger, options in fingers.items():
        i = Hand.fingers.index(finger)
        if not isinstance(options, dict):
            q[i] = np.array(_SHAPES["wrap"][i]) * _unit(options)
            continue
        if i == 0 and "oppose" in options:
            q[i, :2] = _unit(options["oppose"]) * np.array([0.72, -1.16])
            options = {k: v for k, v in options.items() if k != "oppose"}
        for key, value in options.items():
            if key == "bend":
                q[i, 0] = _unit(value) * (1.2 if i == 0 else 1.55)
            elif key == "curl":
                q[i, 2:] = _unit(value) * np.array([1.55, 1.15])
            elif key == "spread":
                q[i, 1] = _unit(value, -1) * 0.69
            else:
                raise ValueError(f"Unknown {finger} control: {key}")
    return q


class HandModel:
    def __init__(self, arm):
        self.arm = arm
        self.hand = arm.hand
        backend = self.hand.device()
        self.transport = backend.transport
        limits = backend.metadata["hand_limits"][arm.index]
        self.low, self.high = np.asarray(limits).reshape(5, 4, 2).transpose(2, 0, 1)

    def angles(self, changes=None, current=None):
        if changes and len(changes) == 20:
            q = np.empty((5, 4))
        else:
            q = self.hand.angles if current is None else current.copy()
            if q is None:
                raise ValueError(
                    f"Missing {self.arm.name} finger angles. Supply a full pose"
                )
        for i, value in changes or ():
            q.flat[i] = value
        if not np.isfinite(q).all():
            raise ValueError("Expected finite finger angles")
        return q

    def local(self, q):
        palm, tips = self.transport.handKinematics(
            self.arm.index, q.ravel().tolist()
        ).to_py()
        return (np.asarray(tips).reshape(5, 3) - palm[:3]) @ np.asarray(
            palm[3:]
        ).reshape(3, 3)

    def pose(self, name, amount, spread, gap_m, fingers):
        if gap_m is None:
            q = _shape(name, 1 if amount is None else amount, spread, fingers)
            return np.clip(q, self.low, self.high)
        gaps = gap_m if isinstance(gap_m, dict) else {"index": gap_m}
        if amount is not None or not gaps or gaps.keys() - set(Hand.fingers[1:]):
            raise ValueError("Use amount or gap_m for index, middle, ring or little")
        distances = np.asarray(list(gaps.values()), float)
        if distances.ndim != 1 or not np.isfinite(distances).all() or (distances < 0).any():
            raise ValueError("Expected non-negative fingertip distances in metres")
        indices = [Hand.fingers.index(f) for f in gaps]
        start = _shape(name, 0, spread, fingers)
        delta = _shape(name, 1, spread, fingers) - start

        def shape(u):
            return np.clip(start + u * delta, self.low, self.high)

        def error(u):
            tips = self.local(shape(u))
            return (np.linalg.norm(tips[indices] - tips[0], axis=1) - distances).min()

        lo, a = 0, error(0)
        for hi in np.linspace(0.0625, 1, 16):
            b = error(hi)
            if a * b <= 0:
                for _ in range(14):
                    mid = (lo + hi) / 2
                    if error(mid) * a > 0:
                        lo = mid
                    else:
                        hi = mid
                return shape(lo if a >= 0 else hi)
            lo, a = hi, b
        raise ValueError(f"Thumb gaps {gaps} m outside this {name} path")

    def anchor(self, name, q):
        tips = self.local(q)
        if name == "pinch_center":
            return tips[:2].mean(axis=0)
        if name == "tripod_center":
            return tips[:3].mean(axis=0)
        if name.endswith("_tip") and name[:-4] in Hand.fingers:
            return tips[Hand.fingers.index(name[:-4])]
        raise ValueError("Expected palm, <finger>_tip, pinch_center or tripod_center")

    def anchor_path(self, name, current, goal, measured, changes, relative, linear):
        target = goal.position.copy()
        if relative or linear:
            if measured is None:
                raise ValueError("Linear or relative anchors require finger angles")
            offset = current.rotation @ self.anchor(name, measured)
            if relative:
                target += offset
        final = self.angles(changes, measured)
        end = self.anchor(name, final)
        if not linear:
            return target, end, None
        start = current.position + offset
        travel = target - start
        change = final - measured
        span = np.max(abs(change))

        def palm_at(u, rotation):
            local = self.anchor(name, measured + u * change) if span and u < 1 else end
            return start + u * travel - rotation @ local

        return target, end, (palm_at, np.linalg.norm(travel), span)

    def geometry(self, pose):
        q = self.angles(self.hand.shape(pose) if pose is not None else None)
        joints = self.arm.robot.angles(side=self.arm.name, required=False)
        palm = self.arm.pose_at(joints) if joints is not None else None
        local = self.local(q)
        gaps = np.linalg.norm(local[1:] - local[0], axis=1)
        result = dict(
            angles=q,
            local_tips=local,
            gaps=dict(zip(Hand.fingers[1:], gaps.tolist(), strict=True)),
            tips=None,
            palm=None,
            palm_normal=None,
            finger_direction=None,
        )
        if palm is not None:
            rotation = palm.rotation
            result.update(
                palm=palm.position,
                palm_normal=rotation[:, 1] * (1 if self.arm.index else -1),
                finger_direction=-rotation[:, 2],
                tips=palm.position + local @ rotation.T,
            )
        return result
