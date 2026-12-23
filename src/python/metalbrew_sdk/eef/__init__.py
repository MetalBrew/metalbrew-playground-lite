from dataclasses import dataclass

import numpy as np

from .wuji_hand2 import SIDES, WujiHand


def _jaw_names(side):
    return (f"dm_{side}_gripper_drive_joint",)


def _hand_names(side):
    return tuple(
        f"{side[0]}_{finger}J{joint}"
        for finger in ("TH", "FF", "MF", "RF", "LF")
        for joint in range(4)
    )


@dataclass(frozen=True)
class EEFSpec:
    type: str
    joint_names: tuple[str, ...]
    hand_tracking: bool = False
    placeholder: bool = False

    @property
    def dof(self):
        return len(self.joint_names)


EEF_SPECS = {
    name: EEFSpec(name, names("left") + names("right"), name == "wuji_hand2")
    for name, names in (("gripper", _jaw_names), ("wuji_hand2", _hand_names))
}


class EndEffector:
    def __init__(self, backend, spec, *, robot, hands=None):
        if hands is not None and (
            spec.type != "wuji_hand2" or backend.environment != "real"
        ):
            raise ValueError(
                "Hand configuration requires Wuji Hand 2 on the real backend"
            )
        available = {side for side in SIDES if backend.tool(side) == spec.type}
        if not available:
            raise ValueError("End effector does not match this robot")
        self.options = {}
        if spec.type == "wuji_hand2":
            self.options = {
                side: dict(options)
                for side, options in (
                    {side: {} for side in available} if hands is None else hands
                ).items()
            }
            if not self.options or not self.options.keys() <= available:
                raise ValueError("Unknown Wuji Hand 2 side")
            if any(options.keys() - {"control"} for options in self.options.values()):
                raise ValueError("Configure hand hardware in the OS")
        self._backend = backend
        self.spec = spec
        self.active = False
        self._sides = tuple(
            i
            for i, side in enumerate(SIDES)
            if side in (self.options or available)
        )
        self._control_sides = tuple(
            i
            for i in self._sides
            if self.options.get(SIDES[i], {}).get("control", True)
        )
        self.robot = robot
        self.applied = np.zeros(spec.dof)
        self.position, self.effort, self.command, self.command_effort = np.zeros(
            (4, spec.dof)
        )

    def start(self):
        self.poll()
        if self.spec.type == "gripper":
            self.command[:] = self._backend.transport.jawTargets().to_py()
        else:
            self.command[:] = self.position
        self.applied[:] = self.position
        self.active = True

    def hand(self, side):
        if self.spec.type != "wuji_hand2" or side not in self.options:
            raise ValueError("Wuji Hand 2 side is unavailable")
        return WujiHand(
            side, control=self.options[side].get("control", True), end_effector=self
        )

    def poll(self):
        width = self.spec.dof // 2
        for side in self._sides:
            positions, efforts = self._backend.device_state(side, self.spec.type)
            target = slice(side * width, (side + 1) * width)
            self.position[target], self.effort[target] = positions, efforts

    def update(self):
        if self.command_effort.any():
            raise ValueError("End effectors expose position control")
        commands = self.command.reshape(2, -1)
        applied = self.applied.reshape(2, -1)
        for side in self._control_sides:
            if self.spec.type == "gripper" and np.isnan(self.command[side]):
                continue
            self._backend.hand(side, commands[side])
            applied[side] = commands[side]
        self.poll()

    def close(self):
        self.active = False
        if self._backend.environment == "real" or self.spec.type == "gripper":
            return
        for side in range(2):
            positions, _ = self._backend.device_state(side)
            self._backend.hand(side, positions)
