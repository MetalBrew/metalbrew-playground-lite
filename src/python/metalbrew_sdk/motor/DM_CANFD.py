from enum import IntEnum

from pyodide.ffi import jsnull

from .._browser import BrowserBackend

__all__ = ["Control_Type", "DM_Motor_Type", "Motor", "MotorControl"]

_DEFAULT_FEEDBACK = (0.0, 0.0, 0.0, 0xFF, 0, 0)


class DM_Motor_Type(IntEnum):
    DM3507 = 0
    DM4310 = 1
    DM4310P = 2
    DM4340 = 3
    DM4340P = 4
    DM6006 = 5
    DM6248P = 6
    DM8006 = 7
    DM8009 = 8
    DM8009P = 9
    DM10010 = 10
    DM10010L = 11
    DM10422P = 12
    DM8520P = 13
    DM6216L = 14
    DM6216P = 15
    DMS3519 = 16
    DMS2325 = 17
    DMH6215 = 18
    DMH3510 = 19
    DMH65 = 20
    DMH55 = 21
    DMG6220 = 22
    DMG8518 = 23
    DMJH11_51 = 24
    DMJH11_101 = 25
    DMJH14_51 = 26
    DMJH14_101 = 27
    DMJH17_51 = 28
    DMJH17_101 = 29
    DMD5730_1EE = 30
    DMD5730_1EC = 31


class Control_Type(IntEnum):
    MIT = 1
    POS_VEL = 2
    VEL = 3
    POS_FORCE = 4


class Motor:
    def __init__(self, motor_type: DM_Motor_Type, slave_id: int, master_id: int):
        self.motor_type, self.slave_id, self.master_id = motor_type, slave_id, master_id
        self._feedback = _DEFAULT_FEEDBACK

    def get_status(self):
        return self._feedback


class MotorControl:
    def __init__(
        self, can_interface="can0", motors=None, group="RightArm", *, instance=None
    ):
        self.can_interface = can_interface
        self._group = group
        self._backend = BrowserBackend(instance=instance)
        self._motors = {}
        self._axes = None
        for motor in motors or ():
            self.add_motor(motor)

    def add_motor(self, motor):
        if self._axes is not None:
            raise RuntimeError("Cannot add motors after initialization")
        if motor.slave_id in self._motors:
            raise ValueError(f"Duplicate motor ID 0x{motor.slave_id:02X}")
        self._motors[motor.slave_id] = motor

    def init(self):
        if self._axes is None:
            info = self._backend.device_info()
            bus = next(
                (
                    bus
                    for bus in info["buses"]
                    if bus["interface"] == self.can_interface
                ),
                None,
            )
            if bus is None or self.can_interface not in info["devices"]:
                raise RuntimeError(f"{self.can_interface}: device is unavailable")
            if self._group and self._group != bus["group"]:
                raise RuntimeError(f"{self.can_interface}: motor group does not match")
            axes = {
                spec["id"]: ("joints", info["joints"].index(spec["joint"]))
                for spec in bus["motors"]
                if spec["joint"] in info["joints"]
            }
            for spec in (
                info["robot_config"]
                .get("eef", {})
                .get("gripper", {})
                .get("devices", ())
            ):
                if (
                    spec["interface"] == self.can_interface
                    and spec["side"] in info["grippers"]
                ):
                    axes[spec["id"]] = ("grippers", spec["side"])
            self._axes = axes
        return self

    @property
    def online(self):
        return frozenset(self.init()._axes or ())

    def refresh_status(self, ids=None):
        axes = self.init()._axes
        assert axes is not None
        snapshot = self._backend.device_snapshot()
        result = []
        for identifier in self._motors if ids is None else ids:
            motor = self._motors[identifier]
            motor._feedback = _DEFAULT_FEEDBACK
            if identifier in axes and snapshot:
                group, index = axes[identifier]
                feedback = snapshot[group][index]
                if feedback is not None and feedback is not jsnull:
                    motor._feedback = tuple(feedback)
                    result.append((identifier, list(feedback)))
        return result

    def close(self, *, disable=True):
        self._axes = None
        for motor in self._motors.values():
            motor._feedback = _DEFAULT_FEEDBACK
