from _metalbrew_playground import bridge
from metalbrew_sdk._messages import messages


class Session:
    def __init__(self):
        self._generation = bridge.generation

    @property
    def transport(self):
        if self._generation != bridge.generation:
            raise RuntimeError(messages["scene"])
        return bridge
