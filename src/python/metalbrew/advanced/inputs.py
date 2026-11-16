from typing import Protocol

from ..geometry import Pose


class PoseInput(Protocol):
    def target_pose(self, site: str = "right_hand_site") -> Pose: ...
