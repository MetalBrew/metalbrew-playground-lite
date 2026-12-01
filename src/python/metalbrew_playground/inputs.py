from typing import Protocol

import numpy as np

from ._session import Session
from .geometry import Pose


class PoseInput(Protocol):
    def target_pose(self, site: str = "right_hand_site") -> Pose: ...


class Handles(Session):
    def target_pose(self, site="right_hand_site"):
        values = np.array(self.transport.target(site).to_py())
        return Pose(values[:3], values[3:].reshape(3, 3))
