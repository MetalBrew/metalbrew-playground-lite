from collections.abc import Sequence
from typing import Any, Protocol

class JSValue(Protocol):
    def to_py(self) -> Any: ...

class Metadata(JSValue, Protocol):
    mode: str
    robot: str
    robotName: str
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
    environment: str
    running: bool
    generation: int
    capabilities: JSValue
    async def start(
        self,
        dt: float,
        position_control: bool,
        end_effector: str | None = None,
        options: str = "{}",
        body: bool = True,
        joints: str = "null",
    ) -> int: ...
    def stop(self, session: int, release: bool) -> None: ...
    def fitPose(
        self,
        site: int,
        pose: Sequence[float],
        q: Sequence[float],
        precision: bool,
    ) -> JSValue: ...
    def positionCommand(
        self, q: Sequence[float], torque: Sequence[float] | None
    ) -> None: ...
    def bias(
        self,
        qpos: Sequence[float] | None,
        qvel: Sequence[float] | None,
        mode: str,
        command: Sequence[Sequence[float]] | None,
    ) -> JSValue: ...
    async def wristIK(self, payload: str) -> JSValue: ...
    def hand(self, side: int, values: Sequence[float]) -> None: ...
    def handFeedback(self, side: int) -> JSValue: ...
    def handSkill(
        self, side: int, pinch: float, wrap: float, x: float, y: float
    ) -> JSValue: ...
    def deviceState(self, side: int, kind: str | None) -> JSValue: ...
    def lift(self, height: float | None) -> None: ...
    def liftHeight(self) -> float: ...
    async def camera(self, name: str, depth: bool) -> JSValue: ...
    def deviceInfo(self) -> JSValue: ...
    def deviceSnapshot(self) -> Any: ...
    async def motorFeedback(self) -> JSValue: ...
    async def cameraFrame(self, name: str, after: int) -> Any: ...
    async def cameraJpeg(self, names: Sequence[str]) -> JSValue: ...
    def com(self) -> JSValue: ...
    def gravityModel(self, q: Sequence[float], com: Sequence[float]) -> JSValue: ...
    def read(self) -> JSValue: ...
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
    async def cycle(self, require_complete: bool) -> None: ...
    def qp(
        self,
        H: Sequence[float],
        f: Sequence[float],
        lower: Sequence[float],
        upper: Sequence[float],
    ) -> JSValue: ...

bridge: Bridge
