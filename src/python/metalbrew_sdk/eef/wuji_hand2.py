import numpy as np

from .._browser import BrowserBackend

SIDES = ("left", "right")


class WujiHand:
    def __init__(
        self,
        side=None,
        serial_number=None,
        effort_limit=1.0,
        kp=1.8,
        kd=0.09,
        disabled_joint=None,
        control=True,
    ):
        if side not in (None, "right", "left"):
            raise ValueError("Expected left or right hand")
        if (
            serial_number is not None
            or effort_limit != 1.0
            or kp != 1.8
            or kd != 0.09
            or disabled_joint is not None
        ):
            raise ValueError(
                "Simulated hand position control has fixed gains and limits"
            )
        self._side = int(side != "left")
        self.closed = False
        self._control = control
        self._backend = BrowserBackend()
        if self._backend.metadata.get("end_effector") != "wuji_hand2":
            raise ValueError("No simulated Wuji Hand 2 in this environment")

    def feedback(self):
        if self.closed:
            return [], [], ""
        positions, efforts = self._backend.device_state(self._side)
        return positions, efforts, ""

    def get_status(self):
        if self.closed:
            raise RuntimeError("Wuji Hand 2 has been closed")
        return np.asarray(self.feedback()[0]).reshape(5, 4)

    def get_feedback(self, position, effort):
        if self.closed:
            raise RuntimeError("Wuji Hand 2 has been closed")
        positions, efforts, _ = self.feedback()
        np.copyto(position, positions)
        np.copyto(effort, efforts)
        return True

    def control_pos(self, value):
        target = np.asarray(value, dtype=float).reshape(20)
        if not self._control or not np.isfinite(target).all():
            raise ValueError("Hand requires an enabled, finite position command")
        self._backend.hand(self._side, target)

    def close(self):
        if self._control:
            positions, _ = self._backend.device_state(self._side)
            self._backend.hand(self._side, positions)
        self._control = False
        self.closed = True
