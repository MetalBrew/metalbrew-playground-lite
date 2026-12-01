from dataclasses import dataclass

import numpy as np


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
    def __init__(self, backend, spec, *, robot):
        if spec.type != backend.metadata.get("end_effector"):
            raise ValueError("End effector does not match the simulated model")
        self._backend = backend
        self.spec = spec
        self.robot = robot
        self.applied = np.zeros(spec.dof)
        self.position, self.effort, self.command, self.command_effort = np.zeros(
            (4, spec.dof)
        )

    def start(self):
        self.poll()
        self.command[:] = self.position
        self.applied[:] = self.position

    def poll(self):
        for side in range(2):
            positions, efforts = self._backend.device_state(side)
            target = slice(side * len(positions), (side + 1) * len(positions))
            self.position[target], self.effort[target] = positions, efforts

    def update(self):
        if self.command_effort.any():
            raise ValueError("Simulated end effectors expose position control")
        for side, command in enumerate(self.command.reshape(2, -1)):
            self._backend.hand(side, command)
        self.applied[:] = self.command
        self.poll()

    def close(self):
        for side in range(2):
            positions, _ = self._backend.device_state(side)
            self._backend.hand(side, positions)
