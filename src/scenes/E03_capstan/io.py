from typing import NamedTuple

from metalbrew_playground._session import Session


class Reading(NamedTuple):
    angle: float
    blue_m: float
    orange_m: float
    blue_n: float
    orange_n: float


class Capstan(Session):
    def turn(self, radians):
        self.transport.call("E03_capstan", "turn", float(radians))

    def read(self):
        values = self.transport.call("E03_capstan", "read", None).to_py()
        return Reading(*values)
