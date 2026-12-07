import math


class WujiHandSkill:
    """Apply the Playground's open, pinch, wrap and thumb controls to a Wuji Hand."""

    def __init__(self, hand):
        self.hand = hand
        self._pinch = self._wrap = 0.0
        self._thumb = (0.0, 0.0)

    def open(self):
        self._pinch = self._wrap = 0.0
        self._thumb = (0.0, 0.0)
        self._apply()

    def pinch(self, amount=1.0):
        self._pinch, self._wrap = self._amount(amount), 0.0
        self._apply()

    def wrap(self, amount=1.0):
        self._wrap, self._pinch = self._amount(amount), 0.0
        self._apply()

    def thumb(self, x=0.0, y=0.0):
        if not all(math.isfinite(value) and -1 <= value <= 1 for value in (x, y)):
            raise ValueError("Thumb inputs must be within [-1, 1]")
        self._thumb = (x, y)
        self._apply()

    @staticmethod
    def _amount(value):
        if not math.isfinite(value) or not 0 <= value <= 1:
            raise ValueError("Grip amount must be within [0, 1]")
        return value

    def _apply(self):
        hand = self.hand
        target = hand._backend.transport.handSkill(
            hand._side, self._pinch, self._wrap, *self._thumb
        ).to_py()
        hand.control_pos(target)
