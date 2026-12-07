import math


class WujiHandSkill:
    """Apply the Playground's open, pinch, wrap and thumb controls to a Wuji Hand."""

    def __init__(self, hand):
        self.hand = hand
        self._pinch = self._wrap = 0.0
        self._thumb = (0.0, 0.0)

    def open(self):
        self.set(pinch=0.0, wrap=0.0, thumb=(0.0, 0.0))

    def pinch(self, amount=1.0):
        self.set(pinch=amount)

    def wrap(self, amount=1.0):
        self.set(wrap=amount)

    def thumb(self, x=0.0, y=0.0):
        self.set(thumb=(x, y))

    def set(self, *, pinch=None, wrap=None, thumb=None):
        next_pinch = self._pinch if pinch is None else self._amount(pinch)
        next_wrap = self._wrap if wrap is None else self._amount(wrap)
        next_thumb = self._thumb if thumb is None else tuple(thumb)
        if len(next_thumb) != 2 or not all(
            math.isfinite(value) and -1 <= value <= 1 for value in next_thumb
        ):
            raise ValueError("Thumb inputs must be within [-1, 1]")
        self._apply(next_pinch, next_wrap, next_thumb)
        self._pinch, self._wrap, self._thumb = next_pinch, next_wrap, next_thumb

    @staticmethod
    def _amount(value):
        if not math.isfinite(value) or not 0 <= value <= 1:
            raise ValueError("Grip amount must be within [0, 1]")
        return value

    def _apply(self, pinch, wrap, thumb):
        hand = self.hand
        target = hand._backend.transport.handSkill(
            hand._side, pinch, wrap, *thumb
        ).to_py()
        hand.control_pos(target)
