"""Joint-space planning against explicit observations and robot geometry."""

import itertools
import json

import numpy as np

from metalbrew_playground.geometry import rotation_error, rotation_vector

DOWN = np.array([[0.0, 0.0, 1.0], [0.0, 1.0, 0.0], [-1.0, 0.0, 0.0]])
SEED = np.array(
    [
        -1.07840247,
        -0.78859163,
        1.30892257,
        0.38675297,
        1.44258204,
        -0.43471407,
        1.30824485,
    ]
)


def rz(yaw):
    return rotation_vector([0, 0, yaw])


def turn(side, yaw=0):
    return rz((1 - 2 * side) * np.pi / 2 + yaw) @ DOWN


class Blocked(ValueError):
    pass


class Planner:
    def __init__(self, model, config, obstacles=()):
        self.model = model
        self.lower = model.lower
        self.upper = model.upper
        self.config = config
        self.fixed = config.get("fixed", []) + list(obstacles)
        self.frames = {}
        self.rng = np.random.default_rng(7)
        self.resolution = 0.012
        self.iterations = 120
        self.repairs = 0
        self.grip = np.zeros(2)
        self.load = {}
        self.targets = {}

    def see(self, kind, name, xy, yaw=0.0, dz=0.0):
        frame = []
        for row in self.config[kind]:
            ball = "radius" in row
            h = np.full(3, row["radius"]) if ball else np.array(row["size"]) / 2
            frame.append(
                {
                    "id": name,
                    "ball": ball,
                    "h": (h + row.get("margin", 0)).tolist(),
                    "center": (rz(yaw) @ row["center"] + [*xy, dz]).tolist(),
                    "rotation": rz(yaw + row.get("yaw", 0)).ravel().tolist(),
                }
            )
        self.frames[name] = frame

    def transform_frames(self, names, rotation, shift):
        for name in names:
            for row in self.frames[name]:
                row["center"] = (rotation @ row["center"] + shift).tolist()
                row["rotation"] = (
                    (rotation @ np.reshape(row["rotation"], (3, 3))).ravel().tolist()
                )

    def configure(self, goals, phase):
        if phase == "close":
            for s, pose in goals.items():
                R, p = pose.rotation, pose.position
                self.load[s] = [
                    dict(
                        row,
                        side=s,
                        center=(R.T @ (row["center"] - p)).tolist(),
                        rotation=(R.T @ np.reshape(row["rotation"], (3, 3)))
                        .ravel()
                        .tolist(),
                    )
                    for row in self.frames.get(self.targets[s], [])
                ]
        world = [item for rows in self.frames.values() for item in rows]
        for row in self.fixed:
            ball = "radius" in row
            h = np.full(3, row["radius"]) if ball else np.array(row["size"]) / 2
            world.append(
                {
                    "id": row["id"],
                    "ball": ball,
                    "center": row["center"],
                    "h": (h + row.get("margin", 0)).tolist(),
                    "rotation": rz(row.get("yaw", 0)).ravel().tolist(),
                }
            )
        free = phase in ("approach", "park", "transit", "back")
        targets = {} if free else self.targets
        carried = (
            [part for s in goals for part in self.load[s]] if phase == "carry" else []
        )
        self.model.configure(
            json.dumps(
                {"targets": targets, "world": world, "carried": carried},
                allow_nan=False,
            )
        )

    def pose(self, s, q):
        v = self.model.tool(s, q)
        return v[:3], v[3:12].reshape(3, 3), v[12:].reshape(6, 7)

    def solve(self, s, base, ind, p, R, lo, hi):
        trial = base.copy()
        q = trial[ind]
        for _ in range(75):
            x, rot, J = self.pose(s, trial)
            v = p - x
            w = rotation_error(rot, R)
            if np.linalg.norm(v) < 1e-5 and np.linalg.norm(w) < 1e-4:
                return q.copy()
            J[3:] *= 0.2
            e = np.r_[v, w * 0.2]
            for _ in range(7):
                dq = J.T @ np.linalg.solve(J @ J.T + 0.00004 * np.eye(6), e)
                hit = ((dq < 0) & (q <= lo + 1e-6)) | ((dq > 0) & (q >= hi - 1e-6))
                if not hit.any():
                    break
                J[:, hit] = 0
            q[:] = np.clip(q + dq / max(1, np.max(abs(dq)) / 0.28), lo, hi)
        if np.linalg.norm(v) > 0.0002 or np.linalg.norm(w) > 0.002:
            raise Blocked(f"IK {s} {p.round(3)}")
        return q.copy()

    def route(self, base, goals, phase):
        # Use one path parameter for both arms. Check interpolated full-body
        # states, including between IK samples, before sending any command.
        self.configure(goals, phase)
        lo, hi = self.lower.copy(), self.upper.copy()
        free = phase in ("approach", "park")
        q = base.copy()
        indices = []
        motion = {}
        n = 1
        for s, goal in goals.items():
            ind = slice(3 + 7 * s, 10 + 7 * s)
            indices.extend(range(ind.start, ind.stop))
            if "shoulder" in self.config:
                (lo if s else hi)[ind.start + 1] = (2 * s - 1) * self.config["shoulder"]
            q[ind] = np.clip(base[ind], lo[ind], hi[ind])
            x, A, _ = self.pose(s, q)
            delta = goal.position - x
            rot = rotation_error(A, goal.rotation)
            if not free:
                n = max(
                    n,
                    int(
                        np.ceil(
                            max(
                                np.linalg.norm(delta) / 0.009,
                                np.linalg.norm(rot) / 0.08,
                            )
                        )
                    ),
                )
            motion[s] = ind, x, A, delta, rot
        if not np.array_equal(q, base) and (
            np.max(abs(q - base)) > 0.003 or self.collision(base)
        ):
            raise Blocked(f"{phase} invalid start")
        path = [q[indices]]
        for u in np.arange(1, n + 1) / n:
            for s, (ind, x, A, delta, rot) in motion.items():
                if free:
                    q[ind] = SEED * ([1, -1, -1, 1, -1, -1, 1] if s else 1)
                q[ind] = self.solve(
                    s,
                    q,
                    ind,
                    x + u * delta,
                    rotation_vector(u * rot) @ A,
                    lo[ind],
                    hi[ind],
                )
            path.append(q[indices])
        try:
            checked = self.check(
                base,
                indices,
                (lo[indices], hi[indices]),
                np.asarray(path),
                free or phase in ("transit", "back"),
            )
        except Blocked as exc:
            raise Blocked(f"{phase} {exc}") from exc
        result = np.tile(base, (len(checked), 1))
        result[:, indices] = checked
        return result

    def collision(self, q):
        if not np.isfinite(q).all():
            raise Blocked("nonfinite configuration")
        return self.model.collision(q, self.grip)

    def check(self, base, indices, limits, path, repair):
        q = base.copy()
        low, high = limits
        if len(path) < 2 or (path < low - 1e-7).any() or (path > high + 1e-7).any():
            raise Blocked("joint limit or empty path")

        def test(x):
            q[indices] = x
            return self.collision(q)

        def edge(a, b):
            n = max(1, int(np.ceil(np.max(abs(b - a)) / self.resolution)))
            for i in range(1, n + 1):
                hit = test(a + (b - a) * (i / n))
                if hit:
                    return hit

        for label, x in [("start", path[0]), ("goal", path[-1])]:
            hit = test(x)
            if hit:
                raise Blocked(f"{label} collision {hit}")
        for a, b in itertools.pairwise(path):
            hit = edge(a, b)
            if hit:
                break
        if not hit:
            return path
        if not repair:
            raise Blocked(f"constrained path {hit}")
        # Bidirectional RRT-Connect. Try small displacements around the
        # original corridor first and alternate tree growth on failure.
        A, B = [[path[0]]], [[path[-1]]]

        def extend(tree, target):
            branch = min(tree, key=lambda p: np.linalg.norm(target - p[-1]))
            delta = target - branch[-1]
            x = branch[-1] + delta / max(1.0, np.linalg.norm(delta) / 0.22)
            if edge(branch[-1], x):
                return
            branch = branch + [x]
            tree.append(branch)
            return branch

        for i in range(self.iterations):
            goal = (
                self.rng.uniform(low, high)
                if i % 4 == 3
                else np.clip(
                    (path[0] + path[-1]) * 0.5 + self.rng.normal(0, 0.25, len(low)),
                    low,
                    high,
                )
            )
            arm = extend(A, goal)
            if arm:
                while other := extend(B, arm[-1]):
                    if np.linalg.norm(arm[-1] - other[-1]) < 1e-8:
                        route = arm + other[-2::-1]
                        if i % 2:
                            route.reverse()
                        final = [route.pop(0)]
                        while route:
                            ix = next(
                                j
                                for j in reversed(range(len(route)))
                                if not edge(final[-1], route[j])
                            )
                            final.append(route[ix])
                            route = route[ix + 1 :]
                        self.repairs += 1
                        return np.array(final)
            A, B = B, A
        raise Blocked(f"no route in {self.iterations} attempts {hit}")
