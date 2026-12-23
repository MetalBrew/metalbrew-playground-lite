import math

from .._browser import BrowserBackend, require_sync


class LiftControl:
    def __init__(self, can_interface="can2", *, instance=None):
        self._bind(BrowserBackend(instance=instance), can_interface)

    def _bind(self, backend, interface):
        self._backend = backend
        self._lift = backend.metadata.get("lift")
        if backend.environment == "real":
            devices = backend.device_info()["devices"]
            if interface is None:
                available = any(name.endswith("-lift") for name in devices)
            else:
                available = f"{interface}-lift" in devices
            if not available:
                raise ValueError("Lift is unavailable for this interface")
        elif self._lift is None:
            raise ValueError("No simulated lift in this environment")
        self._enabled = False
        self._closed = False

    @property
    def height(self):
        state = self.status
        if state is None or state["faults"] or not state["position_valid"]:
            raise RuntimeError("Lift position unavailable")
        return state["height"]

    @property
    def status(self):
        """Measured height, position validity, motor enable and faults on SIM or REAL."""
        if self._closed:
            raise RuntimeError("Lift has been closed")
        return self._backend.lift_status()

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
        self._backend.lift(max(lower, min(upper, self.height)))
        self._enabled = True

    def disable(self):
        if self._backend.environment == "real":
            raise RuntimeError("The connected lift is read-only")
        if self._enabled:
            self._backend.lift(None)
        self._enabled = False

    def close(self):
        if self._enabled:
            self.disable()
        self._closed = True


class Lift(LiftControl):
    def __init__(self, robot):
        self._bind(robot._connect(), None)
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
        return self.height
