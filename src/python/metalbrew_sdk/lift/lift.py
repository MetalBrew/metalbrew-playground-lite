from .._browser import BrowserBackend


class LiftControl:
    def __init__(self, can_interface=None):
        self._backend = BrowserBackend()
        self._lift = self._backend.metadata.get("lift")
        if self._lift is None:
            raise ValueError("No simulated lift in this environment")
        self._enabled = False
        self._closed = False

    def read_height(self):
        if self._closed:
            return None
        return self._backend.lift_height()

    def control_height(self, height_m):
        lower, upper = self._lift["range"]
        if self._closed or not self._enabled or not lower <= height_m <= upper:
            raise ValueError(
                "The lift must be enabled and the target within its stroke"
            )
        self._backend.lift(height_m)

    def enable(self):
        if self._closed:
            raise RuntimeError("Lift has been closed")
        lower, upper = self._lift["range"]
        self._backend.lift(max(lower, min(upper, self._backend.lift_height())))
        self._enabled = True
        return True

    def disable(self):
        if self._enabled:
            self._backend.lift(None)
        self._enabled = False
        return True

    def close(self, *, disable=True):
        if disable:
            self.disable()
        self._closed = True
