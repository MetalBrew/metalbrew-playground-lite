import math

from ..browser import BrowserBackend, require_sync


class LiftControl:
    def __init__(self, can_interface="can2", *, instance=None):
        self.bind(BrowserBackend(instance=instance), can_interface)

    def bind(self, backend, interface):
        self.backend = backend
        self.lift_spec = backend.metadata.get("lift")
        if backend.environment == "real":
            devices = backend.device_info()["devices"]
            if interface is None:
                available = any(name.endswith("-lift") for name in devices)
            else:
                available = f"{interface}-lift" in devices
            if not available:
                raise ValueError("Lift is unavailable for this interface")
        elif self.lift_spec is None:
            raise ValueError("No simulated lift in this environment")
        self.enabled = False
        self.closed = False

    @property
    def height(self):
        """Measured stroke in metres, or None when the device has no valid reading."""
        state = self.status
        if state is None or state["faults"] or not state["position_valid"]:
            return None
        height = state["height"]
        return (
            height
            if isinstance(height, (int, float)) and math.isfinite(height)
            else None
        )

    @property
    def status(self):
        """Measured height, position validity, motor enable and faults on SIM or REAL."""
        if self.closed:
            raise RuntimeError("Lift has been closed")
        return self.backend.lift_status()

    def control_height(self, height_m):
        if self.backend.environment == "real":
            raise RuntimeError("The connected lift is read-only")
        lower, upper = self.lift_spec["range"]
        if self.closed or not self.enabled or not lower <= height_m <= upper:
            raise ValueError(
                "The lift must be enabled and the target within its stroke"
            )
        self.backend.lift(height_m)

    def enable(self):
        if self.backend.environment == "real":
            raise RuntimeError("The connected lift is read-only")
        if self.closed:
            raise RuntimeError("Lift has been closed")
        lower, upper = self.lift_spec["range"]
        height = self.height
        if height is None:
            raise RuntimeError("Lift position unavailable")
        self.backend.lift(max(lower, min(upper, height)))
        self.enabled = True

    def disable(self):
        if self.backend.environment == "real":
            raise RuntimeError("The connected lift is read-only")
        if self.enabled:
            self.backend.lift(None)
        self.enabled = False

    def close(self):
        if self.enabled:
            self.disable()
        self.closed = True


class Lift(LiftControl):
    def __init__(self, robot):
        self.bind(robot.connect(), None)
        self.robot = robot

    def move(self, height, *, duration=2):
        """Set the stroke in metres and return the measured stroke after duration."""
        if self.robot.active:
            raise RuntimeError("Move the lift outside a robot session")
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError("Duration must be finite and positive")
        require_sync()
        self.enable()
        try:
            self.control_height(height)
            self.robot.run(duration=duration)
        finally:
            self.disable()
        return self.height
