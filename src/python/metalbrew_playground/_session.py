from _metalbrew_playground import bridge


class Session:
    def __init__(self):
        self._generation = bridge.generation

    @property
    def transport(self):
        if self._generation != bridge.generation:
            raise RuntimeError("场景对象所属的会话已结束")
        return bridge
