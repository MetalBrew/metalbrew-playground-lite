import numpy as np

from ..browser import BrowserBackend

SIDES = ("left", "right")


def available_hands(*, instance=None):
    backend = BrowserBackend(instance=instance)
    if backend.environment == "real":
        return tuple(backend.device_info()["wuji_hand2"])
    return SIDES if backend.metadata.get("end_effector") == "wuji_hand2" else ()


class WujiHand:
    def __init__(
        self,
        side=None,
        serial_number=None,
        kp=None,
        kd=None,
        disabled_joint=None,
        control=True,
        *,
        end_effector=None,
        instance=None,
    ):
        if side not in (None, *SIDES):
            raise ValueError("Expected left or right hand")
        if (
            serial_number is not None
            or kp is not None
            or kd is not None
            or disabled_joint is not None
        ):
            raise ValueError(
                "Configure device options when creating the robot end effector"
            )
        self.side = int(side != "left")
        self.closed = False
        self.control = control
        self.end_effector = end_effector
        self.backend = (
            end_effector.backend
            if end_effector is not None
            else BrowserBackend(instance=instance)
        )
        if self.backend.environment == "real":
            device = SIDES[self.side]
            if end_effector is None and not control:
                if device not in self.backend.device_info()["wuji_hand2"]:
                    raise ValueError("Wuji Hand 2 side is unavailable")
            elif end_effector is None or device not in end_effector.options:
                raise ValueError(
                    "Use the configured robot end effector to control the real hand"
                )
        elif self.backend.metadata.get("end_effector") != "wuji_hand2":
            raise ValueError("No simulated Wuji Hand 2 in this environment")

    def check(self):
        if self.closed:
            raise RuntimeError("Wuji Hand 2 has been closed")
        if self.end_effector is not None and not self.end_effector.active:
            raise RuntimeError("Wuji Hand 2 requires an active robot session")

    def feedback(self):
        self.check()
        return self.backend.transport.handFeedback(self.side).to_py()

    def get_status(self):
        return np.asarray(self.feedback()[0]).reshape(5, 4)

    def get_feedback(self, position, effort):
        positions, efforts, _ = self.feedback()
        np.copyto(position, positions)
        np.copyto(effort, efforts)

    def control_pos(self, value):
        self.check()
        target = np.asarray(value, dtype=float).reshape(20)
        if not self.control or not np.isfinite(target).all():
            raise ValueError("Hand requires an enabled, finite position command")
        if self.end_effector is not None:
            self.end_effector.command.reshape(2, 20)[self.side] = target
        else:
            self.backend.hand(self.side, target)

    def close(self):
        if self.closed:
            return
        try:
            if self.control and (self.end_effector is None or self.end_effector.active):
                self.control_pos(self.feedback()[0])
        finally:
            self.control = False
            self.closed = True
