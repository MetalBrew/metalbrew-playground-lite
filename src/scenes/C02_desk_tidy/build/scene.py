from typing import ClassVar

import mujoco as mj
import numpy as np
from PIL import Image, ImageDraw

from ...shared.build.references import bindings, ref
from ...shared.build.robot.scene import RobotScene
from ...shared.build.worktable import TABLE_TOP, add_worktable
from .art import grain, keycaps, wallpaper
from .geometry import Studio, contact, contour, metres, yaw
from .objects import TARGETS, props

SURFACE = TABLE_TOP + 0.004


def materials(s):
    for name, color in {
        "ink": "202832",
        "teal": "084e58",
        "walnut": "854c2c",
        "red": "b31008",
        "paper": "e5d2af",
        "ivory": "f9f1df",
        "ochre": "eca331",
        "rubber": "333839",
        "kraft": "973e12",
        "graphite": "505c60",
        "mist": "c8cec7",
        "sage": "365b4e",
    }.items():
        s.finish(name, color)
    s.finish("porcelain", "f6f2e9", 0.24)
    s.finish("steel", "c8cece", 0.27, 0.67)
    s.finish("brass", "d19747", 0.31, 0.62)
    s.finish("screen", "ffffff", 0.29, image=wallpaper())
    mat = Image.new("RGB", (720, 1440), "#43585a")
    d = ImageDraw.Draw(mat)
    d.rounded_rectangle((11, 11, 708, 1428), 31, outline="#a8aea1", width=2)
    for i in range(2):
        d.rounded_rectangle(
            (212 + i * 6, 175 + i * 6, 392 - i * 6, 298 - i * 6),
            12,
            outline="#a8aea1",
            width=2,
        )
    s.finish("felt", "ffffff", 0.93, image=grain(mat, 10))
    s.finish(
        "cork", "ffffff", 0.94, image=grain(Image.new("RGB", (256, 256), "#c38e60"), 21)
    )


def workstation(s, desk):
    s.shell(desk, (310, 0, -2), (440, 920, 4), 24, "felt", uv=True)
    contact(desk, (310, 0, -2), (440, 920, 4), friction=0.83)
    # Monitor faces the operator along -X. Local +Y of the display points up.
    front = (0.5, 0.5, -0.5, -0.5)
    s.shell(desk, (752, 0, 0), (180, 238, 8), 20, "steel")
    s.shell(desk, (796, 0, 110), (42, 55, 220), 12, "graphite")
    s.shell(desk, (760, 0, 237), (522, 308, 23), 9, "ink", front)
    s.shell(desk, (748, 0, 241), (509, 286, 2), 4, "screen", front, uv=True)
    s.shell(desk, (748, 0, 90), (42, 2, 1), 0.8, "steel", front)
    contact(desk, (752, 0, 0), (180, 238, 8))
    contact(desk, (796, 0, 110), (42, 55, 220))
    contact(desk, (759, 0, 237), (26, 522, 308))
    # Sculpted keycaps on a compact keyboard, separate escape and return keys.
    s.shell(desk, (598, 0, 3), (109, 312, 14), 9, "graphite")
    contact(desk, (598, 0, 10), (109, 312, 28))
    labels = []
    for row, widths in enumerate(
        [
            [1.5, 1.5, 1.5, 6, 1.5, 1, 1, 1, 1],
            [2, *[1] * 10, 2, 1, 1],
            [1.75, *[1] * 11, 2.25, 1],
            [1.5, *[1] * 12, 1.5, 1],
            [*[1] * 13, 2, 1],
        ]
    ):
        y = 148
        for j, w in enumerate(widths):
            color = "ivory" if w == 1 else "mist"
            if (row == 4 and j == 0) or (row == 2 and w > 2):
                color = "ochre"
            width = 18.5 * w
            offset = (561 + row * 18.5 - 598, y - width / 2)
            labels.append((row, j, *offset))
            s.loft(
                desk,
                (561 + row * 18.5, y - width / 2, 10),
                "key_" + color,
                ("key", row, j),
                [
                    (0, contour(17, width - 1, 2, 3)),
                    (8, contour(15, width - 3, 3, 3)),
                    (10, contour(13, width - 5, 2, 3)),
                ],
                uv=offset,
            )
            y -= width
    for key in ("ivory", "mist", "ochre"):
        s.finish("key_" + key, "ffffff", image=keycaps(key, labels))
    # A fixed task lamp with a spun shade.
    s.turn(
        desk, (702, 465, -4), [(71, 0), (72, 2), (71, 6), (62, 10), (25, 12)], "sage"
    )
    s.turn(desk, (702, 490, 5), [(7, 0), (7, 301)], "brass")
    s.turn(
        desk, (702, 424, 302), [(8, -73), (8, 73)], "brass", (0.707107, 0.707107, 0, 0)
    )
    s.turn(
        desk,
        (702, 350, 237),
        [
            (66, 0),
            (66, 4),
            (60, 17),
            (34, 52),
            (23, 60),
            (15, 61),
            (14, 76),
            (11, 76),
            (10, 57),
            (29, 50),
            (57, 15),
            (63, 0),
        ],
        "sage",
        closed=True,
    )
    s.turn(desk, (702, 350, 238), [(59, 0), (59, 2)], "ivory")
    contact(desk, (702, 465, 2), (144, 12))
    contact(desk, (702, 490, 153), (14, 300))
    contact(desk, (702, 350, 275), (132, 76))
    contact(desk, (702, 424, 302), (16, 146, 16))


def accessories(s, desk):
    # Mouse in its charging cradle.
    s.shell(desk, (601, -237, 0), (135, 87, 8), 32, "ink")
    s.loft(
        desk,
        (601, -237, 4),
        "porcelain",
        "mouse",
        [
            (z, contour(x, y, r, 12) + (shift, 0))
            for z, x, y, r, shift in [
                (0, 99, 55, 26, 0),
                (5, 108, 61, 29, 0),
                (10, 111, 63, 31, 0),
                (18, 108, 62, 30, -1),
                (25, 87, 58, 28, -8),
                (32, 62, 49, 24, -13),
                (36, 37, 31, 15, -16),
                (37, 16, 15, 7, -17),
            ]
        ],
    )
    s.turn(
        desk, (621, -237, 31), [(9, -3), (9, 3)], "rubber", (0.707107, 0.707107, 0, 0)
    )
    contact(desk, (601, -237, 15), (120, 74, 38))

    # A rosette with cupped, tapered leaves at the far corner.
    pot = s.spec.worldbody.add_body(name="succulent", pos=(0.75, -0.436, TABLE_TOP))
    s.finish("terracotta", "932911", 0.89)
    s.finish("soil", "41312c", 0.94)
    s.finish("leaf", "184922", 0.63)
    s.finish("tip", "49721e", 0.65)
    s.turn(
        pot,
        (0, 0, 0),
        [
            (47, 0),
            (49, 4),
            (60, 96),
            (63, 97),
            (63, 105),
            (59, 109),
            (54, 109),
            (53, 89),
        ],
        "terracotta",
    )
    s.turn(pot, (0, 0, 96), [(54, 0), (54, 3)], "soil")
    a = np.arange(16) * np.pi / 8
    for i in range(33):
        t = i / 33
        length = 94 - 76 * t
        height = 40 + 66 * t
        sections = []
        for u in np.linspace(0, 1, 12):
            width = (1.5 + 19 * np.sin(u * np.pi) ** 0.65) * (1 - 0.4 * t)
            xy = np.column_stack(
                (length * (u + 0.08) + width * 0.42 * np.cos(a), width * np.sin(a))
            )
            sections.append((height * (1 - (1 - u) ** 1.55), xy))
        s.loft(
            pot,
            (0, 0, 98),
            "tip" if i % 4 == 0 or i > 25 else "leaf",
            ("leaf", i),
            sections,
            yaw(i * 2.4),
        )
    contact(pot, (0, 0, 54), (125, 108))
    contact(pot, (0, 0, 149), (182, 96))


def storage(s):
    def fixture(name, x, y):
        return s.spec.worldbody.add_body(name=name, pos=[x * 0.001, y * 0.001, SURFACE])

    tray = fixture("tray", 277, -321)
    s.loft(
        tray,
        (0, 0, 0),
        "sage",
        "tray",
        [
            (z, contour(w, h, r))
            for z, w, h, r in [
                (0, 256, 218, 18),
                (3, 262, 224, 20),
                (21, 266, 228, 22),
                (23, 264, 226, 21),
                (23, 257, 219, 18),
                (20, 255, 217, 17),
                (8, 251, 213, 16),
                (5, 247, 209, 14),
            ]
        ],
    )
    contact(tray, (0, 0, 2.5), (258, 220, 5))
    for sign in (-1, 1):
        contact(tray, (sign * 129, 0, 14), (6, 217, 18))
        contact(tray, (0, sign * 110, 14), (256, 6, 18))
    for name, drink in zip(
        ("coaster_a", "coaster_b"), ("flask", "coffee"), strict=True
    ):
        x, y, h = TARGETS[drink]
        disk = fixture(name, x, y)
        s.shell(disk, (0, 0, 2), (100, 100, h), 49.9, "cork", uv=True)
        contact(disk, (0, 0, 2), (100, h), friction=0.9)


def workcell():
    spec = mj.MjSpec()
    spec.compiler.degree = False
    add_worktable(spec, "wood")
    s = Studio(spec)
    materials(s)
    desk = spec.worldbody.add_body(name="office", pos=(0, 0, SURFACE))
    pedestal = spec.worldbody.add_body(name="plinth")
    s.shell(pedestal, (0, 0, 92.5), (156, 280, 185), 14, "graphite")
    s.shell(pedestal, (0, 0, 7), (159, 296, 14), 15, "ink")
    contact(pedestal, (0, 0, 92.5), (156, 280, 185))
    workstation(s, desk)
    accessories(s, desk)
    storage(s)
    bodies = {}
    for name, (x, y, z) in TARGETS.items():
        b = spec.worldbody.add_body(
            name=name, pos=[x * 0.001, y * 0.001, SURFACE + z * 0.001 + 0.0001]
        )
        b.add_freejoint(name=name)
        bodies[name] = b
    props(s, bodies)
    return spec


class DeskScene(RobotScene):
    camera: ClassVar = {"position": [0.175, 2.11, -0.875], "target": [0.38, 0.855, 0]}

    def __init__(self, *, grippers=True):
        super().__init__(
            grippers=grippers,
            base_z=0.77,
            environment=workcell(),
            object_names=list(TARGETS),
            position_servos=True,
        )
        self.tune_position_servos()

    def export_metadata(self):
        return bindings(
            self.model,
            supports={
                name: ref("body", "objects/" + name)
                for name in ("tray", "office", "coaster_a", "coaster_b")
            },
            desk={
                name: {
                    "id": ref("body", "objects/" + name),
                    "q": ref("qpos", "objects/" + name),
                    "v": ref("dof", "objects/" + name),
                    "target": metres(target) + np.array([0, 0, SURFACE]),
                }
                for name, target in TARGETS.items()
            },
        )


create_scene = DeskScene
