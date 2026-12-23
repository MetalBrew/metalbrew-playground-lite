import numpy as np
from contourpy import contour_generator
from matplotlib import font_manager
from PIL import Image, ImageDraw, ImageFont

PRESETS = ("M", "A", "B", "8", "MB", "CNC", "2026")
PIXEL = 0.001
CUTTER_RADIUS = 0.002
DEPTH = 0.006
CLEARANCE = 0.025
CENTER = np.array((0.43, -0.13))
HALF_SIZE = np.array((0.115, 0.170))
BASE = 0.748
RELIEF = 0.100
FEED_RATE = 0.0875
SURFACES = ("球面", "波浪面", "复合函数面", "圆柱弧面")


def surface_height(x, y, kind="球面"):
    u, v = x - CENTER[0], y - CENTER[1]
    if kind == "球面":
        return BASE + 0.095 + np.sqrt(np.maximum(0.42**2 - u * u - v * v, 1e-8)) - 0.42
    if kind == "波浪面":
        return BASE + 0.070 + 0.014 * np.sin(22 * u) * np.cos(20 * v)
    if kind == "复合函数面":
        return (
            BASE
            + 0.065
            + 0.012 * np.sin(25 * u + 8 * v)
            + 0.012 * np.cos(20 * v - 6 * u)
            + 0.20 * u * v
        )
    return BASE + 0.060 + 0.035 * (1 - (v / HALF_SIZE[1]) ** 2) + np.zeros_like(u)


def surface_normal(x, y, kind="球面"):
    u, v = x - CENTER[0], y - CENTER[1]
    if kind == "球面":
        radius = np.sqrt(max(0.42**2 - u * u - v * v, 1e-8))
        dx, dy = -u / radius, -v / radius
    elif kind == "波浪面":
        dx = 0.308 * np.cos(22 * u) * np.cos(20 * v)
        dy = -0.28 * np.sin(22 * u) * np.sin(20 * v)
    elif kind == "复合函数面":
        dx = 0.30 * np.cos(25 * u + 8 * v) + 0.072 * np.sin(20 * v - 6 * u) + 0.20 * v
        dy = 0.096 * np.cos(25 * u + 8 * v) - 0.24 * np.sin(20 * v - 6 * u) + 0.20 * u
    else:
        dx, dy = 0, -0.070 * v / HALF_SIZE[1] ** 2
    normal = np.array((-dx, -dy, 1.0))
    return normal / np.linalg.norm(normal)


def character_mask(text):
    font_path = font_manager.findfont(
        font_manager.FontProperties(family="DejaVu Sans", weight="bold")
    )
    font = ImageFont.truetype(font_path, 128)
    left, top, right, bottom = font.getbbox(text)
    glyph = Image.new("L", (round(right - left), round(bottom - top)))
    ImageDraw.Draw(glyph).text((-left, -top), text, font=font, fill=255)
    scale = min(224 / glyph.width, 110 / glyph.height)
    glyph = glyph.resize(
        (round(glyph.width * scale), round(glyph.height * scale)),
        Image.Resampling.LANCZOS,
    )
    image = Image.new("L", (240, 124))
    image.paste(
        glyph, ((image.width - glyph.width) // 2, (image.height - glyph.height) // 2)
    )
    mask = np.asarray(image) >= 128
    centers = mask.copy()
    radius = round(CUTTER_RADIUS / PIXEL)
    for row in range(-radius, radius + 1):
        for col in range(-radius, radius + 1):
            if row * row + col * col <= radius * radius:
                centers &= np.roll(mask, (row, col), axis=(0, 1))
    return centers


def pocket_strokes(mask):
    strokes = []
    for row in range(0, mask.shape[0], 3):
        edges = np.flatnonzero(np.diff(np.pad(mask[row].astype(int), (1, 1))))
        for first, last in zip(edges[::2], edges[1::2] - 1):
            pixels = np.array(((row, first), (row, last)))
            strokes.append(CENTER + (pixels - (np.array(mask.shape) - 1) / 2) * PIXEL)
    return np.asarray(strokes)


def milling_path(text):
    mask = character_mask(text)
    rows, cols = mask.shape
    x = CENTER[1] + (np.arange(cols) - (cols - 1) / 2) * PIXEL
    y = CENTER[0] + (np.arange(rows) - (rows - 1) / 2) * PIXEL
    contours = [
        np.asarray(line)[:, ::-1]
        for line in contour_generator(x=x, y=y, z=mask.astype(float)).lines(0.5)
    ]
    points, phases = [], []

    def append(point, phase):
        points.append(point)
        phases.append(phase)

    def approach(start):
        if points:
            append((*points[-1][:2], CLEARANCE), "抬刀")
        append((*start, CLEARANCE), "移动")
        append((*start, -DEPTH), "进刀")

    for loop in contours:
        approach(loop[0])
        for point in loop[1:]:
            append((*point, -DEPTH), "轮廓雕刻")

    remaining = pocket_strokes(mask)
    previous = np.asarray(points[-1][:2])
    while len(remaining):
        nearest = np.argmin(np.linalg.norm(remaining - previous, axis=2))
        index, end = divmod(int(nearest), 2)
        start, finish = remaining[index] if end == 0 else remaining[index, ::-1]
        samples = np.linspace(
            previous,
            start,
            max(2, int(np.linalg.norm(start - previous) / PIXEL * 2) + 1),
        )
        pixels = np.rint(
            (samples - CENTER) / PIXEL + ((rows - 1) / 2, (cols - 1) / 2)
        ).astype(int)
        if not mask[pixels[:, 0], pixels[:, 1]].all():
            approach(start)
        elif not np.array_equal(start, previous):
            append((*start, -DEPTH), "内部填充")
        if not np.array_equal(finish, start):
            append((*finish, -DEPTH), "内部填充")
        previous = finish
        remaining = np.delete(remaining, index, axis=0)
    append((*previous, CLEARANCE), "抬刀")
    return np.asarray(points), tuple(phases)
