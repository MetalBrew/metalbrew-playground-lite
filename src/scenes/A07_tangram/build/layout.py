from dataclasses import dataclass

import mujoco
import numpy as np

from ...shared.build.worktable import TABLE_TOP

WORKSPACE_BOUNDS = np.array(((0.24, -0.41), (0.64, 0.41)))
CLEARANCE = 0.015
EDGE_MARGIN = 0.012


def rotation(quaternion):
    matrix = np.empty((3, 3))
    mujoco.mju_quat2Mat(matrix.ravel(), quaternion)
    return matrix


def yaw_quaternion(yaw):
    return np.array((np.cos(yaw / 2), 0, 0, np.sin(yaw / 2)))


def bounds(vertices, pose):
    points = vertices @ rotation(pose[3:]).T + pose[:3]
    return np.array((points.min(axis=0), points.max(axis=0)))


def separate(first, second, clearance=CLEARANCE):
    return bool(
        np.any(
            np.maximum(first[0, :2] - second[1, :2], second[0, :2] - first[1, :2])
            >= clearance
        )
    )


@dataclass(frozen=True, slots=True)
class Layout:
    index: int
    board: np.ndarray
    pieces: np.ndarray


class LayoutSampler:
    def __init__(self, manifest, names, seed, *, assembled=False, orientation="mixed"):
        self.assembled = assembled
        self.orientation = orientation
        self.rng = np.random.default_rng(seed)
        self.targets = np.array(
            [manifest["objects"][name]["target_position_m"] for name in names]
        )
        self.vertices = [
            np.concatenate(manifest["objects"][name]["collisions"]) for name in names
        ]
        lower, upper = WORKSPACE_BOUNDS + np.array((EDGE_MARGIN, -EDGE_MARGIN))[:, None]
        width = (upper[0] - lower[0] - 2 * CLEARANCE) / 3
        self.regions = np.array(
            [
                ((x, y0), (x + width, y1))
                for x in lower[0] + np.arange(3) * (width + CLEARANCE)
                for y0, y1 in ((lower[1], -0.215), (0.215, upper[1]))
            ]
        )
        self.index = 0

    def sample(self):
        board = (
            np.array((0.44, 0, TABLE_TOP, 1, 0, 0, 0))
            if self.assembled
            else np.r_[
                self.rng.uniform((0.436, -0.004), (0.444, 0.004)),
                TABLE_TOP,
                yaw_quaternion(
                    self.rng.uniform(-0.04, 0.04) + self.rng.integers(2) * np.pi
                ),
            ]
        )
        pieces = np.zeros((len(self.vertices), 7))
        if self.assembled:
            pieces[:, :3] = self.targets @ rotation(board[3:]).T + board[:3]
            pieces[:, 3:] = board[3:]
        else:
            for i, region in enumerate(
                self.rng.permutation(self.regions)[: len(pieces)]
            ):
                yaw = self.rng.uniform(-0.05, 0.05) + self.rng.integers(2) * np.pi
                quaternion = yaw_quaternion(yaw)
                inverted = self.orientation == "inverted" or (
                    self.orientation == "mixed" and self.rng.integers(2)
                )
                if inverted:
                    quaternion = np.array((0, quaternion[0], quaternion[3], 0))
                pose = pieces[i]
                pose[3:] = quaternion
                extent = bounds(self.vertices[i], pose)
                pose[:2] = self.rng.uniform(
                    region[0] - extent[0, :2], region[1] - extent[1, :2]
                )
                pose[2] = TABLE_TOP + 0.0017 - extent[0, 2]
        layout = Layout(self.index, board, pieces)
        self.index += 1
        return layout
