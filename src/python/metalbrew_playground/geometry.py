import numpy as np


class Pose:
    def __init__(self, position, rotation=None):
        self.position = np.array(position, dtype=float)
        self.rotation = (
            np.eye(3)
            if rotation is None
            else np.array(rotation, dtype=float).reshape(3, 3)
        )

    def copy(self):
        return Pose(self.position.copy(), self.rotation.copy())


def rotation_error(current, target):
    relative = np.asarray(target) @ np.asarray(current).T
    cosine = np.clip((np.trace(relative) - 1) / 2, -1, 1)
    angle = np.arccos(cosine)
    vector = np.array(
        [
            relative[2, 1] - relative[1, 2],
            relative[0, 2] - relative[2, 0],
            relative[1, 0] - relative[0, 1],
        ]
    )
    if angle < 1e-7:
        return vector / 2
    if np.pi - angle < 1e-5:
        values, vectors = np.linalg.eigh((relative + np.eye(3)) / 2)
        return vectors[:, np.argmax(values)] * angle
    return vector * angle / (2 * np.sin(angle))


def rotation_vector(vector):
    vector = np.asarray(vector, dtype=float)
    angle = np.linalg.norm(vector)
    if angle < 1e-10:
        return np.eye(3)
    x, y, z = vector / angle
    skew = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + np.sin(angle) * skew + (1 - np.cos(angle)) * (skew @ skew)
