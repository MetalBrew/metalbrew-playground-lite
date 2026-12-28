import numpy as np


class Pose:
    """Metres and a unit quaternion in wxyz order."""

    def __init__(self, position, quaternion=(1, 0, 0, 0)):
        self.position = np.array(position, dtype=float)
        q = np.asarray(quaternion, dtype=float)
        norm = np.linalg.norm(q)
        if (
            self.position.shape != (3,)
            or q.shape != (4,)
            or not np.isfinite(self.position).all()
            or not 0 < norm < np.inf
        ):
            raise ValueError("Expected finite xyz and nonzero wxyz")
        self.quaternion = q / norm

    @property
    def rotation(self):
        w, x, y, z = self.quaternion
        return np.array(
            [
                [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
            ]
        )

    @classmethod
    def from_rotation(cls, position, rotation):
        vector = rotation_error(np.eye(3), rotation)
        half = np.linalg.norm(vector) / 2
        return cls(position, np.r_[np.cos(half), vector * 0.5 * np.sinc(half / np.pi)])

    def offset(self, *, x=0, y=0, z=0):
        return Pose(self.position + [x, y, z], self.quaternion)

    def __repr__(self):
        return f"Pose(position={self.position.round(5)}, quaternion={self.quaternion.round(5)})"


def rotation_error(current, target):
    relative = np.asarray(target) @ np.asarray(current).T
    cosine = np.clip((np.trace(relative) - 1) / 2, -1, 1)
    vector = np.array(
        [
            relative[2, 1] - relative[1, 2],
            relative[0, 2] - relative[2, 0],
            relative[1, 0] - relative[0, 1],
        ]
    )
    magnitude = np.linalg.norm(vector)
    angle = np.arctan2(magnitude / 2, cosine)
    if angle < 1e-7:
        return vector / 2
    if np.pi - angle < 1e-5:
        _, axes = np.linalg.eigh((relative + relative.T) / 2)
        axis = axes[:, -1]
        return axis * (-angle if axis @ vector < 0 else angle)
    return vector * (angle / magnitude)


def rotation_vector(vector):
    vector = np.asarray(vector, dtype=float)
    angle = np.linalg.norm(vector)
    if angle < 1e-10:
        return np.eye(3)
    x, y, z = vector / angle
    skew = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + np.sin(angle) * skew + (1 - np.cos(angle)) * (skew @ skew)


def target_pose(goal, current):
    if isinstance(goal, Pose):
        return goal
    values = np.asarray(goal, dtype=float)
    if values.shape == (3,):
        return Pose(values, current.quaternion)
    if values.shape == (7,):
        return Pose(values[:3], values[3:])
    raise ValueError("Expected Pose, xyz or xyz + wxyz")
