import matplotlib.pyplot as plt
import numpy as np
from contourpy import contour_generator
from matplotlib import font_manager
from PIL import Image, ImageDraw, ImageFont

from metalbrew_playground.geometry import Pose


def character_mask(text, pixel, cutter_radius):
    font_path = font_manager.findfont(
        font_manager.FontProperties(family="DejaVu Sans", weight="bold"), fallback_to_default=False
    )
    font = ImageFont.truetype(font_path, 128)
    if not text.strip():
        raise ValueError("Enter text / 请输入雕刻文字")
    left, top, right, bottom = font.getbbox(text)
    glyph = Image.new("L", (round(right - left), round(bottom - top)))
    ImageDraw.Draw(glyph).text((-left, -top), text, font=font, fill=255)
    scale = min(224 / glyph.width, 110 / glyph.height)
    glyph = glyph.resize(
        (round(glyph.width * scale), max(1, round(glyph.height * scale))),
        Image.Resampling.LANCZOS,
    )
    image = Image.new("L", (240, 124))
    image.paste(
        glyph, ((image.width - glyph.width) // 2, (image.height - glyph.height) // 2)
    )
    mask = np.asarray(image) >= 128
    centers = mask.copy()
    radius = round(cutter_radius / pixel)
    for row in range(-radius, radius + 1):
        for col in range(-radius, radius + 1):
            if row * row + col * col <= radius * radius:
                centers &= np.roll(mask, (row, col), axis=(0, 1))
    return centers


def pocket_strokes(mask, center, pixel, fill_step):
    strokes = []
    origin = (np.array(mask.shape) - 1) / 2
    for row in range(0, mask.shape[0], fill_step):
        edges = np.flatnonzero(np.diff(np.pad(mask[row], 1)))
        for first, last in zip(edges[::2], edges[1::2] - 1):
            pixels = np.array(((row, first), (row, last)))
            strokes.append(center + (pixels - origin) * pixel)
    return np.asarray(strokes)


def milling_path(mask, center, pixel, fill_step, depth, clearance):
    center = np.asarray(center)
    rows, cols = mask.shape
    x = center[1] + (np.arange(cols) - (cols - 1) / 2) * pixel
    y = center[0] + (np.arange(rows) - (rows - 1) / 2) * pixel
    contours = [
        np.asarray(line)[:, ::-1]
        for line in contour_generator(x=x, y=y, z=mask.astype(float)).lines(0.5)
    ]
    if not contours:
        raise ValueError("No machinable contours / 文字没有可加工的轮廓")
    points = []

    def approach(start):
        if points:
            points.append((*points[-1][:2], clearance))
        points.append((*start, clearance))
        points.append((*start, -depth))

    # 每段先抬刀、移动，再沿曲面法线进刀。
    for loop in contours:
        approach(loop[0])
        for point in loop[1:]:
            points.append((*point, -depth))

    # 就近连接填充线，跨过空白时抬刀。
    remaining = pocket_strokes(mask, center, pixel, fill_step)
    previous = np.asarray(points[-1][:2])
    while len(remaining):
        nearest = np.argmin(np.linalg.norm(remaining - previous, axis=2))
        index, end = divmod(int(nearest), 2)
        start, finish = remaining[index] if end == 0 else remaining[index, ::-1]
        samples = np.linspace(
            previous,
            start,
            max(2, int(np.linalg.norm(start - previous) / pixel * 2) + 1),
        )
        pixels = np.rint(
            (samples - center) / pixel + ((rows - 1) / 2, (cols - 1) / 2)
        ).astype(int)
        if not mask[pixels[:, 0], pixels[:, 1]].all():
            approach(start)
        elif not np.array_equal(start, previous):
            points.append((*start, -depth))
        if not np.array_equal(finish, start):
            points.append((*finish, -depth))
        previous = finish
        remaining = np.delete(remaining, index, axis=0)
    points.append((*previous, clearance))
    return np.asarray(points)


def preview(points, text):
    plt.plot(points[:, 1], points[:, 0], linewidth=0.7)
    plt.axis("equal")
    plt.xlabel("y / m")
    plt.ylabel("x / m")
    plt.title(f"Toolpath: {text}")
    plt.show()


def tool_pose(point, sample, mount):
    x, y, offset = point
    # 曲面法线确定刀轴，再逆变换工具装配得到腕部位姿。
    normal = np.asarray(sample["normal"], dtype=float)
    axis = -normal
    across = np.array([0, normal[2], -normal[1]])
    across /= np.linalg.norm(across)
    rotation = np.column_stack((axis, across, np.cross(axis, across)))
    tip = np.array([x, y, sample["height"]]) + offset * normal
    tool = np.eye(4)
    tool[:3, :3] = rotation
    tool[:3, 3] = tip - rotation @ np.asarray(mount["tip"])
    wrist = tool @ np.asarray(mount["inverse"])
    return Pose(wrist[:3, 3], wrist[:3, :3])
