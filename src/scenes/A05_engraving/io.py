import numpy as np
from metalbrew_playground._session import Session


class Stock(Session):
    def _call(self, method, value=None):
        result = self.transport.call("A05_engraving", method, value)
        return result.to_py() if hasattr(result, "to_py") else result

    @property
    def surface(self):
        return self._call("configuration")["surface"]

    @surface.setter
    def surface(self, value):
        self._call("surface", value)

    @property
    def surfaces(self):
        return self._call("configuration")["surfaces"]

    @property
    def mount(self):
        return self._call("configuration")["tool"]

    def sample(self, xy):
        return self._call("sample", np.asarray(xy, dtype=float).tolist())

    def reset(self):
        self._call("reset")

    def cutting(self, enabled):
        self._call("cutting", bool(enabled))
