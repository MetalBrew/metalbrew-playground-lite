import math

CLOSED = 2.5290127834954


def jaw_width(drive):
    angle = min(CLOSED, max(0, drive)) + 0.309662353589851
    rod = math.asin((0.012947250003 - 0.02752 * math.sin(angle)) / 0.037815)
    travel = 0.06375 - 0.02752 * math.cos(angle) - 0.037815 * math.cos(rod)
    return min(0.105, max(0.0, 0.105 - 2 * travel))


def jaw_angle(width):
    if not math.isfinite(width) or not 0 <= width <= 0.105:
        raise ValueError("Jaw opening in metres, 0 to 0.105")
    lo, hi = 0.0, CLOSED
    for _ in range(28):
        mid = (lo + hi) / 2
        if jaw_width(mid) > width:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2
