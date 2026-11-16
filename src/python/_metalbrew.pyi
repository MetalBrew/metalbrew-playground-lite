from collections.abc import Sequence
from typing import Any, Protocol

class JSValue(Protocol):
    def to_py(self) -> Any: ...

class Metadata(JSValue, Protocol):
    mode: str
    robot: str
    groups: JSValue
    bodies: JSValue
    cameras: JSValue
    home: JSValue
    joints: JSValue
    sites: JSValue
    lower: JSValue
    upper: JSValue

class Bridge(Protocol):
    meta: Metadata
    running: bool
    generation: int
    capabilities: JSValue
    def start(self, dt: float) -> None: ...
    def stop(self) -> None: ...
    def position(self, q: Sequence[float]) -> None: ...
    async def solve(
        self,
        site: int,
        pose: Sequence[float],
        q: Sequence[float],
        backend: str,
        precision: bool,
    ) -> JSValue: ...
    def gripper(self, side: int, value: float) -> None: ...
    async def camera(self, name: str) -> JSValue: ...
    def com(self) -> JSValue: ...
    def gravityModel(self, q: Sequence[float], com: Sequence[float]) -> JSValue: ...
    def read(self) -> JSValue: ...
    def gravity(self, q: Sequence[float]) -> JSValue: ...
    def pose(self, site: int, q: Sequence[float]) -> JSValue: ...
    def jacobian(self, site: int, q: Sequence[float]) -> JSValue: ...
    def control(
        self,
        kp: Sequence[float],
        kd: Sequence[float],
        position: Sequence[float],
        velocity: Sequence[float],
        feedforward: Sequence[float],
    ) -> None: ...
    async def cycle(self) -> None: ...
    def qp(
        self,
        H: Sequence[float],
        f: Sequence[float],
        lower: Sequence[float],
        upper: Sequence[float],
    ) -> JSValue: ...

bridge: Bridge
