import math

from ..browser import BrowserBackend


class DMGripper:
    def __init__(self, side, config, *, instance=None):
        if side not in ("left", "right"):
            raise ValueError("Expected left or right side")
        self.closed = False
        self.side = int(side == "right")
        self.backend = BrowserBackend(instance=instance)
        if self.backend.tool(side) != "gripper":
            raise ValueError(f"No gripper on {side}")

    def control_pos(self, position, *, gain=1.0):
        if self.closed:
            raise RuntimeError("Gripper has been closed")
        if gain != 1.0 or not math.isfinite(position):
            raise ValueError("Gripper requires a finite position and unit gain")
        self.backend.hand(self.side, [position])

    def close(self):
        if not self.closed:
            position, _ = self.backend.device_state(self.side, "gripper")
            self.backend.hand(self.side, position)
            self.closed = True
