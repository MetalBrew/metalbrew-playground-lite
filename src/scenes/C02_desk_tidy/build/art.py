"""Original print artwork, textile grain and desktop wallpaper."""

import numpy as np
from PIL import Image, ImageDraw, ImageFont


def grain(image, amount):
    noise = np.random.default_rng(23).normal(0, amount, (image.height, image.width, 1))
    return Image.fromarray(np.clip(np.asarray(image) + noise, 0, 255).astype("uint8"))


def wallpaper():
    sky = Image.new("RGB", (960, 540))
    draw = ImageDraw.Draw(sky)
    for y in range(540):
        draw.line(
            (0, y, 960, y),
            tuple(
                int(v)
                for v in np.interp(y, [0, 320, 540], [0, 1, 1])
                * np.array([200, 108, 15])
                + [47, 103, 130]
            ),
        )
    draw.ellipse((599, 134, 731, 266), fill="#ffefb6")
    rng = np.random.default_rng(18)
    x = np.arange(960)
    for i, c in enumerate(["#b77661", "#875b59", "#474458", "#234052", "#122d3a"]):
        y = 268 + 44 * i + 52 * np.sin(x / 172 + i * 1.33) + 15 * np.sin(x / 57 + 2 * i)
        for k in [36, 16, 5, 2]:
            nodes = np.arange(0, 1000, k)
            y += np.interp(x, nodes, rng.normal(0, k * 0.34, len(nodes)))
        draw.polygon([(0, 540), *zip(x.tolist(), y.tolist()), (959, 540)], fill=c)
    draw.text((58, 50), "17:42", font=ImageFont.load_default(84), fill="#fff6e4")
    draw.text(
        (62, 142),
        "MONDAY    /    STUDIO",
        font=ImageFont.load_default(20),
        fill="#fff6e4",
    )
    for i, c in enumerate(
        ["#efbc65", "#5fadb4", "#fff5db", "#ce5f47", "#6895bf", "#f6dd95"]
    ):
        x = 364 + 40 * i
        draw.rounded_rectangle((x, 490, x + 27, 517), 6, fill=c)
        draw.line((x + 7, 504, x + 20, 504), fill="#384654", width=3)
    return grain(sky, 2)


def cover(number, color):
    page = Image.new("RGB", (320, 480), "#" + color)
    d = ImageDraw.Draw(page)
    cream = "#fff3cf"
    d.text((30, 38), "FIELD NOTES", font=ImageFont.load_default(34), fill=cream)
    d.line((30, 87, 244, 87), fill=cream, width=3)
    d.text((28, 100), f"0{number}", font=ImageFont.load_default(80), fill=cream)
    for i in range(16):
        d.arc((-80, 239 + i * 10, 230, 563 + i * 10), 185, 355, fill=cream, width=3)
    return grain(page, 7).transpose(Image.Transpose.ROTATE_270)


def keycaps(key, labels):
    base = {"ivory": "#f9f1df", "mist": "#c8cec7", "ochre": "#eca331"}[key]
    image = Image.new("RGB", (1200, 420), base)
    draw = ImageDraw.Draw(image)
    legends = [
        ["Ctrl", "Fn", "Alt", "", "Alt", "<", "v", ">", "+"],
        ["Shift", *"ZXCVBNM,./", "Shift", "^", "-"],
        ["Caps", *"ASDFGHJKL;'", "Enter", "Pg"],
        ["Tab", *"QWERTYUIOP[]", "\\", "Del"],
        ["Esc", *"1234567890-=", "Back", "~"],
    ]
    for row, j, x, y in labels:
        label = legends[row][j]
        draw.text(
            (600 - y * 4, 210 - x * 4),
            label,
            font=ImageFont.load_default(17 if len(label) > 1 else 23),
            anchor="mm",
            fill="#293639",
        )
    return image.transpose(Image.Transpose.ROTATE_270)
