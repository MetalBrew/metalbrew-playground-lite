from typing import TYPE_CHECKING

from .geometry import Pose as Pose

if TYPE_CHECKING:
    from .simulation import Simulation as Simulation

__all__ = ["Pose", "Simulation"]


def __getattr__(name):
    if name == "Simulation":
        from .simulation import Simulation

        return Simulation
    raise AttributeError(name)
