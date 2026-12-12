from dataclasses import dataclass
from types import MappingProxyType

from pyodide.ffi import jsnull

from .._browser import BrowserBackend

__all__ = ["EncoderStatus", "ExoSystem", "Node"]


@dataclass(frozen=True, slots=True)
class EncoderStatus:
    angle: float
    velocity: float
    encoder_status: int
    encoder_crc_ok: bool
    node_state: int
    fault_code: int
    sync_sequence: int = 0
    velocity_valid: bool = True


class Node:
    def __init__(self, system, node_id):
        self._system = system
        self.node_id = node_id

    def get_status(self):
        return self._system.get_status(self.node_id)


class ExoSystem:
    def __init__(self, port):
        self.port = port
        self._backend = BrowserBackend()
        if not self._backend.device_info()["encoder"]:
            raise RuntimeError("Waist encoder is unavailable")
        self._closed = False
        self.devices = MappingProxyType({i: Node(self, i) for i in range(1, 9)})

    def open(self):
        return self

    def get_status(self, node_id=None):
        values = (
            None if self._closed else self._backend.device_snapshot().get("encoder")
        )
        rows = {} if values is None or values is jsnull else values
        if node_id is not None:
            row = rows.get(str(node_id))
            return None if row is None else EncoderStatus(*row)
        return {
            identifier: EncoderStatus(*rows[str(identifier)])
            if str(identifier) in rows
            else None
            for identifier in self.devices
        }

    def close(self):
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()
