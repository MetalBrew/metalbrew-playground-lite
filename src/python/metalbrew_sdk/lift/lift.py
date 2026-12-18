import math

from pyodide.ffi import jsnull

from .._browser import BrowserBackend, require_sync


class LiftControl:
    def __init__(self, can_interface):
        self._backend = BrowserBackend()
        self._lift = self._backend.metadata.get("lift")
        if self._backend.environment == "real":
            info = self._backend.device_info()
            if f"{can_interface}-lift" not in info["devices"]:
                raise ValueError("Lift is unavailable for this interface")
        elif self._lift is None:
            raise ValueError("No simulated lift in this environment")
        self._enabled = False
        self._closed = False

    def read_height(self):
        if self._closed:
            return None
        if self._backend.environment == "real":
            state = self.get_status()
            if (
                state
                and state["position_valid"]
                and state["stroke_valid"]
                and not state["stroke_calibrating"]
                and not state["faults"]
                and math.isfinite(state["height"])
            ):
                return state["height"]
            return None
        return self._backend.lift_height()

    def get_status(self):
        if self._closed or self._backend.environment == "sim":
            return None
        state = self._backend.device_snapshot().get("lift")
        return None if state is jsnull else state

    def control_height(self, height_m):
        if self._backend.environment == "real":
            raise RuntimeError("The connected lift is read-only")
        lower, upper = self._lift["range"]
        if self._closed or not self._enabled or not lower <= height_m <= upper:
            raise ValueError(
                "The lift must be enabled and the target within its stroke"
            )
        self._backend.lift(height_m)

    def enable(self):
        if self._backend.environment == "real":
            raise RuntimeError("The connected lift is read-only")
        if self._closed:
            raise RuntimeError("Lift has been closed")
        lower, upper = self._lift["range"]
        self._backend.lift(max(lower, min(upper, self._backend.lift_height())))
        self._enabled = True
        return True

    def disable(self):
        if self._backend.environment == "real":
            raise RuntimeError("The connected lift is read-only")
        if self._enabled:
            self._backend.lift(None)
        self._enabled = False
        return True

    def close(self, *, disable=True):
        if disable and self._enabled:
            self.disable()
        self._closed = True


class Lift(LiftControl):
    def __init__(self, robot):
        backend = robot._connect()
        interface = None
        if backend.environment == "real":
            devices = backend.device_info()["devices"]
            interface = next(
                (d.removesuffix("-lift") for d in devices if d.endswith("-lift")), None
            )
        super().__init__(interface)
        self._robot = robot

    def move(self, height, *, duration=2):
        """Set the stroke in metres and return the measured stroke after duration."""
        if self._robot._active:
            raise RuntimeError("Move the lift outside a robot session")
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError("Duration must be finite and positive")
        require_sync()
        self.enable()
        try:
            self.control_height(height)
            self._robot.run(duration=duration)
        finally:
            self.disable()
        return self.read_height()
