import numpy as np

from .._browser import BrowserBackend

SIDES = ("left", "right")


def available_hands():
    backend = BrowserBackend()
    if backend.environment == "real":
        return tuple(backend.device_info().get("wuji_hand2", ()))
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
        self._side = int(side != "left")
        self.closed = False
        self._control = control
        self._end_effector = end_effector
        self._backend = (
            end_effector._backend if end_effector is not None else BrowserBackend()
        )
        if self._backend.environment == "real":
            device = SIDES[self._side]
            if end_effector is None and not control:
                if device not in self._backend.device_info().get("wuji_hand2", ()):
                    raise ValueError("Wuji Hand 2 side is unavailable")
            elif end_effector is None or device not in end_effector.options:
                raise ValueError(
                    "Use the configured robot end effector to control the real hand"
                )
        elif self._backend.metadata.get("end_effector") != "wuji_hand2":
            raise ValueError("No simulated Wuji Hand 2 in this environment")

    def _check(self):
        if self.closed:
            raise RuntimeError("Wuji Hand 2 has been closed")
        if self._end_effector is not None and not self._end_effector.active:
            raise RuntimeError("Wuji Hand 2 requires an active robot session")

    def feedback(self):
        if self.closed:
            return [], [], ""
        if self._end_effector is not None and not self._end_effector.active:
            return [], [], ""
        positions, efforts, error = self._backend.transport.handFeedback(
            self._side
        ).to_py()
        return positions, efforts, error

    def get_status(self):
        self._check()
        positions, _, error = self.feedback()
        if error or len(positions) != 20:
            raise RuntimeError(error or "Wuji Hand 2 feedback is unavailable")
        return np.asarray(positions).reshape(5, 4)

    def get_feedback(self, position, effort):
        self._check()
        positions, efforts, error = self.feedback()
        if error:
            raise RuntimeError(error)
        if len(positions) != 20 or len(efforts) != 20:
            raise RuntimeError("Incomplete Wuji Hand 2 feedback")
        np.copyto(position, positions)
        np.copyto(effort, efforts)

    def control_pos(self, value):
        self._check()
        target = np.asarray(value, dtype=float).reshape(20)
        if not self._control or not np.isfinite(target).all():
            raise ValueError("Hand requires an enabled, finite position command")
        if self._end_effector is not None:
            self._end_effector.command.reshape(2, 20)[self._side] = target
        else:
            self._backend.hand(self._side, target)

    def close(self):
        if self.closed:
            return
        if self._control and (self._end_effector is None or self._end_effector.active):
            positions, _, error = self.feedback()
            if len(positions) == 20 and not error:
                self.control_pos(positions)
        self._control = False
        self.closed = True
