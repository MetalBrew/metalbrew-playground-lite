"""Read the two waist channels forwarded by the Playground Gateway."""

from typing import NamedTuple

from pyodide.ffi import jsnull

from .._browser import BrowserBackend

__all__ = ["AXES", "EncoderStatus", "WaistEncoder"]
AXES = ("waist_roll", "waist_pitch")


class EncoderStatus(NamedTuple):
    angle: float | None
    velocity: float | None
    encoder_status: int
    encoder_crc_ok: bool
    node_state: int
    fault_code: int
    sync_sequence: int
    valid: bool


class WaistEncoder:
    def __init__(self, *, instance=None):
        self._backend = BrowserBackend(backend="real", instance=instance)
        if not self._backend.device_info().get("encoder"):
            raise RuntimeError("Waist encoder is unavailable")
        self._closed = False

    def read(self):
        states = dict.fromkeys(AXES)
        if self._closed:
            return states
        rows = self._backend.device_snapshot().get("encoder")
        if rows is None or rows is jsnull:
            return states
        for axis in AXES:
            row = rows.get(axis)
            if row is not None and row is not jsnull:
                states[axis] = EncoderStatus(*(None if n is jsnull else n for n in row))
        return states

    @property
    def waist_roll(self):
        return self.read()["waist_roll"]

    @property
    def waist_pitch(self):
        return self.read()["waist_pitch"]

    def calibrate(self, axis, position=0.0):
        raise NotImplementedError("Calibration requires the robot console")

    def close(self):
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()
