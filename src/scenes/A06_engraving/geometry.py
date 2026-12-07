import numpy as np
from metalbrew_playground.geometry import Pose


def tool_pose(point, sample, mount):
    x, y, offset = point
    # 曲面法线确定刀轴，再逆变换工具装配得到腕部位姿。
    normal = np.asarray(sample["normal"], dtype=float)
    axis = -normal
    across = np.array([0, normal[2], -normal[1]])
    across /= np.linalg.norm(across)
    rotation = np.column_stack((axis, across, np.cross(axis, across)))
    tip = np.array([x, y, sample["height"]]) + offset * normal
    tool = np.eye(4)
    tool[:3, :3] = rotation
    tool[:3, 3] = tip - rotation @ np.asarray(mount["tip"])
    wrist = tool @ np.asarray(mount["inverse"])
    return Pose(wrist[:3, 3], wrist[:3, :3])
