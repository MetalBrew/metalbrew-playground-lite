import numpy as np
from metalbrew import Pose

from ._session import Session


class Handles(Session):
    def target_pose(self, site="right_hand_site"):
        values = np.array(self.transport.target(site).to_py())
        return Pose(values[:3], values[3:].reshape(3, 3))
