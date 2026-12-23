import math

from .._browser import BrowserBackend


class DMGripper:
    def __init__(self, side, config, *, instance=None):
        if side not in ("left", "right"):
            raise ValueError("Expected left or right side")
        self.side = side
        self._closed = False
        self._side = int(side == "right")
        self._backend = BrowserBackend(instance=instance)
        if self._backend.tool(side) != "gripper":
            raise ValueError(f"No gripper on {side}")

    def control_pos(self, position, *, gain=1.0):
        if self._closed:
            raise RuntimeError("Gripper has been closed")
        if gain != 1.0 or not math.isfinite(position):
            raise ValueError(
                "Gripper requires a finite position and unit gain"
            )
        self._backend.hand(self._side, [position])

    def close(self):
        if not self._closed:
            position, _ = self._backend.device_state(self._side, "gripper")
            self._backend.hand(self._side, position)
            self._closed = True
