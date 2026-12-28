from math import cos, pi, sin

from .art import cover
from .geometry import contact, contour

# The free body origin is the centre of its footprint. The third coordinate
# is support height above the mat, including any lower books.
TARGETS = {
    "journal_1": (275, 310, 0),
    "journal_2": (275, 310, 32),
    "journal_3": (275, 310, 64),
    "stapler": (340, -269, 5),
    "earbuds": (214, -373, 5),
    "tape": (214, -269, 5),
    "stamp": (340, -373, 5),
    "flask": (160, 295, 4),
    "coffee": (404, 270, 4),
}


def journal(s, b, i):
    name = f"linen_{i}"
    color = ["b54e34", "20536b", "d99027"][i - 1]
    s.finish(name, color, 0.84)
    s.finish(name + "_print", "ffffff", 0.84, image=cover(i, color))
    s.shell(b, (0, 0, 1.2), (96, 64, 2.4), 5, name)
    s.shell(b, (0, 0, 30.8), (96, 64, 2.4), 5, name + "_print", uv=True)
    s.shell(b, (0, 30, 16), (96, 4, 29), 1.9, name)
    for j in range(6):
        s.shell(
            b,
            (0, 0, 2.4 + (j + 0.5) * 27.2 / 6),
            (92, 60, 27.2 / 6),
            3,
            "ivory" if j % 2 else "paper",
        )
    s.shell(b, (0, -22, 31.9), (94, 4, 0.45), 1, "ink")
    s.shell(b, (-47, 10, 13), (5, 6, 0.8), 1, "ochre")
    contact(b, (0, 0, 16), (96, 64, 32), 118, 0.72)


def flask(s, b):
    s.turn(
        b,
        (0, 0, 0),
        [
            (26, 0),
            (29, 1),
            (31, 5),
            (31, 124),
            (30, 128),
            (27, 131),
            (24, 132),
            (24, 142),
        ],
        "teal",
    )
    s.turn(b, (0, 0, 0), [(27, 0), (30, 1), (31, 3), (31.1, 7)], "rubber")
    s.turn(b, (0, 0, 0), [(24, 131), (25, 133), (25, 139)], "steel")
    s.turn(b, (0, 0, 0), [(27, 138), (28, 139), (28, 157), (27, 160), (24, 161)], "ink")
    s.turn(b, (0, 0, 160), [(20, 0), (20, 1), (19, 1.5)], "teal")
    for i in range(3):
        s.turn(b, (0, 0, 142 + 4 * i), [(28, 0), (28.4, 0.3), (28, 0.8)], "rubber")
    contact(b, (0, 0, 65), (62, 130), 175, 0.73)
    contact(b, (0, 0, 145.5), (56, 31), 43, 0.69)


def coffee(s, b):
    s.turn(b, (0, 0, 0), [(27, 0), (28, 1), (29, 9), (34, 100), (36, 105)], "ivory")
    profile = [(30, 24)]
    for z in range(25, 81, 3):
        r = 30 + z * 0.055
        profile.extend([(r, z), (r + 0.55, z + 0.6), (r + 0.55, z + 1.9), (r, z + 2.5)])
    s.turn(b, (0, 0, 0), profile, "kraft")
    s.turn(
        b,
        (0, 0, 0),
        [
            (35, 102),
            (37, 103),
            (37, 107),
            (36, 108),
            (34, 108),
            (33, 114),
            (31, 115),
            (28, 115),
            (26, 112),
        ],
        "ivory",
    )
    s.shell(b, (0, 28, 115), (15, 4, 0.6), 1.8, "ink")
    contact(b, (0, 0, 12), (56, 24), 41, 0.55)
    contact(b, (0, 0, 63), (68, 78), 92, 0.78)
    contact(b, (0, 0, 108.5), (74, 13), 9, 0.55)


def stapler(s, b):
    s.shell(b, (0, 0, 5), (102, 39, 10), 6, "ink")
    s.shell(b, (-24, 0, 10), (38, 23, 2), 4, "steel")
    s.shell(b, (32, 0, 21), (25, 30, 27), 5, "steel")
    s.shell(b, (0, 0, 24), (96, 25, 9), 3, "steel", (cos(0.045), 0, sin(0.045), 0))
    s.loft(
        b,
        (0, 0, 0),
        "red",
        "handle",
        [
            (27, contour(95, 33, 9)),
            (32, contour(102, 38, 11)),
            (43, contour(100, 38, 12)),
            (48, contour(91, 34, 12)),
            (51, contour(69, 27, 12) + (-6, 0)),
            (52, contour(44, 20, 9) + (-10, 0)),
        ],
    )
    s.turn(b, (32, 0, 21), [(5, -16), (5, 16)], "ink", (0.707107, 0.707107, 0, 0))
    contact(b, (0, 0, 5), (102, 39, 10), 51, 0.82)
    contact(b, (32, 0, 18.5), (25, 30, 17), 34)
    contact(b, (0, 0, 38), (100, 38, 24), 66)


def earbuds(s, b):
    s.loft(
        b,
        (0, 0, 0),
        "porcelain",
        "case",
        [
            (z, contour(w, h, r))
            for z, w, h, r in [
                (0, 42, 24, 10),
                (2, 52, 34, 14),
                (6, 60, 42, 17),
                (11, 64, 45, 19),
                (19, 64, 45, 19),
            ]
        ],
    )
    s.shell(b, (0, 0, 19.5), (63, 44, 1), 18, "rubber")
    s.loft(
        b,
        (0, 0, 0),
        "porcelain",
        "cap",
        [
            (z, contour(w, h, r))
            for z, w, h, r in [
                (20, 64, 45, 19),
                (25, 63, 44, 18),
                (30, 58, 40, 16),
                (33, 49, 32, 14),
                (34, 39, 22, 10),
            ]
        ],
    )
    s.shell(b, (0, -22.5, 14), (5, 1, 1.7), 0.45, "teal")
    s.shell(b, (0, 21.8, 19), (25, 2, 7), 0.9, "steel")
    contact(b, (0, 0, 3), (46, 29, 6), 10)
    contact(b, (0, 0, 19), (62, 44, 26), 47, 0.52)


def stamp(s, b):
    s.turn(b, (0, 0, 0), [(22, 0), (24, 1), (24, 8), (23, 10), (19, 11)], "red")
    s.turn(
        b,
        (0, 0, 0),
        [
            (22, 10),
            (22, 14),
            (21, 16),
            (14, 19),
            (11, 23),
            (10, 32),
            (12, 41),
            (18, 48),
            (20, 54),
            (20, 61),
            (17, 67),
            (13, 70),
            (8, 71),
        ],
        "walnut",
    )
    s.turn(b, (0, 0, 0), [(11, 26), (11, 30)], "brass")
    contact(b, (0, 0, 8), (48, 16), 32, 0.91)
    contact(b, (0, 0, 29), (22, 26), 11)
    contact(b, (0, 0, 56), (39, 28), 20)


def tape(s, b):
    s.turn(
        b,
        (0, 0, 0),
        [(18, 0), (31, 0), (32, 1), (32, 33), (31, 34), (18, 34)],
        "ochre",
        closed=True,
    )
    s.turn(b, (0, 0, 0), [(15, 0), (18, 0), (18, 34), (15, 34)], "paper", closed=True)
    for i in range(16):
        a = i * pi / 8
        contact(b, (23.5 * cos(a), 23.5 * sin(a), 17), (17, 9.3, 34), 3, 0.62, a)


def props(s, bodies):
    for i in range(1, 4):
        journal(s, bodies[f"journal_{i}"], i)
    for make in (flask, coffee, stapler, earbuds, stamp, tape):
        make(s, bodies[make.__name__])
