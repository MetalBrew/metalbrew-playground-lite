import itertools
import math


def box_vertices(low, high):
    return list(itertools.product(*zip(low, high)))


def tool_shells(name):
    if name == "carton":
        pieces = []
        for side in range(4):
            angle = side * math.pi / 2
            points = [
                (x, y, z)
                for z, half in ((0, 0.034), (0.17648418, 0.0549356))
                for x in (-half, half)
                for y in (half - 0.0012, half)
            ]
            pieces.append(
                [
                    (
                        x * math.cos(angle) - y * math.sin(angle),
                        x * math.sin(angle) + y * math.cos(angle),
                        z,
                    )
                    for x, y, z in points
                ]
            )
        pieces.append(box_vertices((-0.034, -0.034, 0), (0.034, 0.034, 0.0012)))
    else:
        pieces = [
            [
                (x, y, z)
                for x, top in ((-0.13148348, 0.001), (-0.119, 0.012), (0.039, 0.012))
                for y in (-0.048, 0.048)
                for z in (0, top)
            ]
        ]
        profile = (
            (-0.13148348, 0.001),
            (-0.115, 0.034),
            (-0.09, 0.055),
            (-0.05, 0.07058575),
            (0.039, 0.07058575),
        )
        for sign in (-1, 1):
            for first, second in itertools.pairwise(profile):
                pieces.append(
                    [
                        (x, sign * y, z)
                        for x, top in (first, second)
                        for y in (0.036, 0.048)
                        for z in (0, top)
                    ]
                )
        pieces.extend(
            (
                box_vertices((0.023, -0.048, 0.012), (0.039, 0.048, 0.07058575)),
                box_vertices(
                    (0.039, -0.0188, 0.04582542), (0.13148348, 0.0188, 0.07058575)
                ),
            )
        )
    return [
        {"name": f"{name}_collision_{index:03}", "vertices": points}
        for index, points in enumerate(pieces)
    ]


def native_boxes(parts):
    for part in parts:
        points = part["vertices"]
        low = tuple(min(p[axis] for p in points) for axis in range(3))
        high = tuple(max(p[axis] for p in points) for axis in range(3))
        corners = box_vertices(low, high)
        if min(b - a for a, b in zip(low, high)) > 1e-6 and all(
            min(sum((a - b) ** 2 for a, b in zip(p, q)) for q in points) < 1e-14
            for p in corners
        ):
            part["box"] = {
                "pos": [(a + b) / 2 for a, b in zip(low, high)],
                "size": [(b - a) / 2 for a, b in zip(low, high)],
            }
    return parts
