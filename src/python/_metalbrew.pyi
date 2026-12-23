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

class Device(Protocol):
    id: str
    serial: int
    meta: Metadata
    environment: str
    running: bool
    async def acquireSimulation(self) -> None: ...
    def jawTargets(self) -> JSValue: ...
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
    def base(self) -> JSValue: ...
    def selfCollision(self, q: Sequence[float]) -> str: ...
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
    def hand(self, side: int, values: Sequence[float]) -> None: ...
    def handFeedback(self, side: int) -> JSValue: ...
    def deviceState(self, side: int, kind: str | None) -> JSValue: ...
    def lift(self, height: float | None) -> None: ...
    def liftStatus(self) -> JSValue | None: ...
    async def camera(self, name: str, depth: bool) -> JSValue: ...
    def deviceInfo(self) -> JSValue: ...
    def deviceSnapshot(self) -> JSValue: ...
    def joint(self, name: str) -> JSValue: ...
    async def cameraFrame(
        self, name: str, after: int | None, timeout: float | None
    ) -> Any: ...
    async def cameraJpeg(
        self, names: Sequence[str], timeout: float | None
    ) -> JSValue | None: ...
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
    async def cycle(self) -> None: ...

class Bridge(Protocol):
    generation: int
    revision: int
    taskId: int
    environment: str
    selected: str | None
    def resolve(self, id: str, serial: int | None = None) -> Device: ...
    def bind(
        self, backend: str | None, id: str | None, model: str | None, can_create: bool
    ) -> Any: ...

bridge: Bridge
