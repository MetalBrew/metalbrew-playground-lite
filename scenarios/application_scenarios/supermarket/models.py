from functools import cache
from itertools import product
from math import cos, pi, sin

import mujoco
import numpy as np
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation

from ..worktable import TABLE_TOP

VISUAL = {"contype": 0, "conaffinity": 0, "mass": 0}
CONTACT = {
    "group": 3,
    "contype": 128,
    "conaffinity": 511,
    "condim": 4,
    "friction": (1.04, 0.011, 0.0005),
    "solref": (0.006, 1),
}
SHELVES = (0.760, 0.940)
BASKET = (0.504, -0.228, TABLE_TOP)
BASKET_BOTTOM = (0.105, 0.145)
BASKET_OPENING = (0.119, 0.161)
BASKET_RIM = 0.105
SCREEN = (0.169, 0.228)
SCREEN_SURFACE = 0.0114

FINISHES = {
    "zinc": ((0.48, 0.53, 0.56, 1), 0.76, 0.43),
    "rack_steel": ((0.27, 0.34, 0.37, 1), 0.68, 0.48),
    "tray": ((0.66, 0.69, 0.69, 1), 0.55, 0.40),
    "fastener": ((0.77, 0.79, 0.79, 1), 0.77, 0.26),
    "rubber_foot": ((0.046, 0.066, 0.074, 1), 0.02, 0.86),
    "price_rail": ((0.115, 0.163, 0.163, 1), 0.10, 0.47),
    "shelf_badge": ((0.11, 0.64, 0.47, 1), 0.07, 0.52),
    "basket_hdpe": ((0.068, 0.34, 0.27, 1), 0.06, 0.48),
    "basket_rim": ((0.044, 0.27, 0.22, 1), 0.04, 0.43),
    "handle": ((0.072, 0.14, 0.135, 1), 0.22, 0.40),
    "graphite": ((0.085, 0.11, 0.125, 1), 0.46, 0.40),
    "frame": ((0.24, 0.285, 0.31, 1), 0.69, 0.33),
    "glass": ((0.083, 0.11, 0.114, 1), 0.19, 0.22),
    "power": ((0.1, 0.78, 0.51, 1), 0.06, 0.25),
}


@cache
def beveled_mesh(size, radius):
    half = np.array(size) / 2
    nodes = []
    for axis in range(3):
        bevel = np.full(3, radius)
        bevel[axis] = 0
        nodes.extend((half - bevel) * sign for sign in product((-1, 1), repeat=3))
    vertices = np.array(nodes)
    hull = ConvexHull(vertices)
    faces = hull.simplices.copy()
    triangles = vertices[faces]
    facing = np.cross(
        triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]
    )
    reverse = np.einsum("ij,ij->i", facing, hull.equations[:, :3]) < 0
    faces[reverse] = faces[reverse][:, (0, 2, 1)]
    normals = hull.equations[:, :3]
    return {
        "uservert": vertices.ravel(),
        "userface": faces.ravel(),
        "usernormal": normals.ravel(),
        "userfacenormal": np.repeat(np.arange(len(faces)), 3),
    }


def collision(body, name, pos, size, quat=(1, 0, 0, 0)):
    body.add_geom(
        name=f"{name}_collision",
        pos=pos,
        quat=quat,
        type=mujoco.mjtGeom.mjGEOM_BOX,
        size=np.array(size) / 2,
        **CONTACT,
    )


class Models:
    def __init__(self, spec):
        self.spec = spec
        self.meshes = {}
        for name, (rgba, metallic, roughness) in FINISHES.items():
            spec.add_material(
                name=name, rgba=rgba, metallic=metallic, roughness=roughness
            )

    def box(
        self,
        body,
        name,
        pos,
        size,
        material,
        radius=0.002,
        quat=(1, 0, 0, 0),
        solid=False,
    ):
        size = tuple(round(float(length), 6) for length in size)
        radius = min(radius, min(size) * 0.32)
        key = (size, radius)
        if key not in self.meshes:
            mesh = f"sheet_chamfer_{len(self.meshes)}"
            self.spec.add_mesh(name=mesh, **beveled_mesh(size, radius))
            self.meshes[key] = mesh
        body.add_geom(
            name=name,
            pos=pos,
            quat=quat,
            type=mujoco.mjtGeom.mjGEOM_MESH,
            meshname=self.meshes[key],
            material=material,
            **VISUAL,
        )
        if solid:
            collision(body, name, pos, size, quat)

    def rod(self, body, name, start, end, radius, material):
        body.add_geom(
            name=name,
            type=mujoco.mjtGeom.mjGEOM_CYLINDER,
            fromto=(*start, *end),
            size=(radius, 0, 0),
            material=material,
            **VISUAL,
        )

    def support(self, body, name, start, end, width, depth, material, front):
        axis = np.subtract(end, start)
        length = np.linalg.norm(axis)
        up = axis / length
        front = np.asarray(front)
        rotation = Rotation.from_matrix(
            np.column_stack((front, np.cross(up, front), up))
        )
        self.box(
            body,
            name,
            np.add(start, end) / 2,
            (depth, width, length),
            material,
            quat=rotation.as_quat(scalar_first=True),
        )

    def rack(self, pos, quat):
        body = self.spec.worldbody.add_body(name="shelf", pos=pos, quat=quat)
        depth, length = 0.232, 0.542
        half_depth, half_length = depth / 2, length / 2
        post_x, post_y = half_depth - 0.0065, half_length + 0.001
        xs, ys = (-post_x, post_x), (-post_y, post_y)
        upper_deck = SHELVES[-1] - TABLE_TOP
        post_top = upper_deck + 0.0125
        post_height = post_top - 0.0025
        for column, x in enumerate(xs):
            for side, y in enumerate(ys):
                stem = f"upright_{column}_{side}"
                self.box(
                    body,
                    stem,
                    (x, y, post_top - post_height / 2),
                    (0.019, 0.019, post_height),
                    "rack_steel",
                    solid=True,
                )
                self.box(
                    body,
                    f"{stem}_cap",
                    (x, y, post_top + 0.0035),
                    (0.021, 0.021, 0.007),
                    "rubber_foot",
                )
                self.box(
                    body,
                    f"{stem}_foot",
                    (x, y, 0.006),
                    (0.041, 0.037, 0.012),
                    "rubber_foot",
                    solid=True,
                )
                for i, z in enumerate(np.linspace(0.026, post_top - 0.0185, 8)):
                    self.box(
                        body,
                        f"{stem}_slot_{i}",
                        (x + (-1 if column == 0 else 1) * 0.00966, y, z),
                        (0.0005, 0.010, 0.0035),
                        "price_rail",
                    )
                for i, z in enumerate((0.013, upper_deck - 0.009)):
                    direction = -1 if side == 0 else 1
                    self.rod(
                        body,
                        f"{stem}_bolt_{i}",
                        (x, y + direction * 0.009, z),
                        (x, y + direction * 0.011, z),
                        0.0039,
                        "fastener",
                    )
        for level, height in enumerate(SHELVES):
            z = height - TABLE_TOP
            self.box(
                body,
                f"shelf_deck_{level}",
                (0, 0, z - 0.006),
                (depth, length, 0.012),
                "tray",
                solid=True,
            )
            for edge in (-1, 1):
                self.box(
                    body,
                    f"fold_{level}_{edge}",
                    (edge * (half_depth - 0.002), 0, z - 0.010),
                    (0.010, length - 0.015, 0.021),
                    "zinc",
                )
                self.box(
                    body,
                    f"rail_{level}_{edge}",
                    (edge * (half_depth + 0.005), 0, z - 0.010),
                    (0.005, length - 0.023, 0.013),
                    "price_rail",
                )
                for i, y in enumerate((-half_length + 0.041, 0, half_length - 0.042)):
                    self.box(
                        body,
                        f"rail_badge_{level}_{edge}_{i}",
                        (edge * (half_depth + 0.008), y, z - 0.010),
                        (0.001, 0.039, 0.008),
                        "shelf_badge",
                    )
        for i, y in enumerate(ys):
            y += (-1 if i == 0 else 1) * 0.0095
            self.support(
                body,
                f"diagonal_{i}",
                (xs[0], y, 0.036),
                (xs[1], y, upper_deck - 0.028),
                0.012,
                0.004,
                "zinc",
                (0, 1, 0),
            )

    def shopping_basket(self):
        body = self.spec.worldbody.add_body(name="shopping_basket", pos=BASKET)
        self.box(
            body,
            "basket_bottom",
            (0, 0, 0.009),
            (0.224, 0.304, 0.018),
            "basket_rim",
            radius=0.005,
            solid=True,
        )
        self.box(
            body,
            "basket_floor",
            (0, 0, 0.018),
            (0.209, 0.289, 0.004),
            "basket_hdpe",
            radius=0.001,
        )
        for i, x in enumerate(np.linspace(-0.089, 0.089, 9)):
            self.box(
                body,
                f"floor_rib_{i}",
                (x, 0, 0.021),
                (0.003, 0.270, 0.002),
                "basket_rim",
                radius=0.0006,
            )
        for axis, (start, stop) in enumerate(
            zip(BASKET_BOTTOM, BASKET_OPENING, strict=True)
        ):
            tangent = 1 - axis
            count = 18 if axis == 0 else 13
            for sign in (-1, 1):
                stem = f"basket_side_{axis}_{sign}"
                angle = np.arctan2((stop - start) * sign, BASKET_RIM - 0.018)
                turn = Rotation.from_rotvec(
                    (0, angle, 0) if axis == 0 else (-angle, 0, 0)
                ).as_quat(scalar_first=True)

                def vector(normal, along, z, axis=axis):
                    return (normal, along, z) if axis == 0 else (along, normal, z)

                wall = (BASKET_RIM - 0.018) / cos(angle)
                span = 2 * (BASKET_BOTTOM[tangent] + BASKET_OPENING[tangent]) / 2
                collision(
                    body,
                    stem,
                    vector(sign * (start + stop) / 2, 0, 0.0615),
                    vector(0.009, span + 0.016, wall),
                    turn,
                )
                for i, fraction in enumerate(np.linspace(-1, 1, count)):
                    width = 0.012 if i in (0, count - 1) else 0.0055
                    self.box(
                        body,
                        f"{stem}_slat_{i}",
                        vector(
                            sign * (start + stop) / 2,
                            fraction * (span / 2 - 0.003),
                            0.0615,
                        ),
                        vector(0.007, width, wall),
                        "basket_hdpe",
                        quat=turn,
                    )
                for i, level in enumerate((0.022, 0.050, 0.081, BASKET_RIM)):
                    ratio = (level - 0.018) / (BASKET_RIM - 0.018)
                    edge = start + ratio * (stop - start)
                    length = 2 * (
                        BASKET_BOTTOM[tangent]
                        + ratio * (BASKET_OPENING[tangent] - BASKET_BOTTOM[tangent])
                    )
                    lip = level == BASKET_RIM
                    self.box(
                        body,
                        f"{stem}_rail_{i}",
                        vector(sign * edge, 0, level),
                        vector(
                            0.017 if lip else 0.009,
                            length + 0.015,
                            0.013 if lip else 0.005,
                        ),
                        "basket_rim" if lip else "basket_hdpe",
                        radius=0.003,
                    )
        for side in (-1, 1):
            for edge in (-1, 1):
                self.rod(
                    body,
                    f"handle_pin_{side}_{edge}",
                    (edge * 0.115, side * 0.115, 0.092),
                    (edge * 0.129, side * 0.115, 0.092),
                    0.009,
                    "handle",
                )
                self.box(
                    body,
                    f"handle_arm_{side}_{edge}",
                    (edge * 0.13, side * 0.136, 0.087),
                    (0.009, 0.052, 0.012),
                    "handle",
                )
            self.box(
                body,
                f"basket_handle_{side}",
                (0, side * 0.165, 0.083),
                (0.264, 0.014, 0.014),
                "handle",
                radius=0.004,
            )
            self.box(
                body,
                f"basket_grip_{side}",
                (0, side * 0.165, 0.083),
                (0.091, 0.021, 0.019),
                "rubber_foot",
                radius=0.004,
            )

    def terminal(self):
        angle = 14 * pi / 180
        yaw = 153 * pi / 180
        mount = self.spec.worldbody.add_body(
            name="terminal_mount",
            pos=(0.755, -0.465, TABLE_TOP),
            quat=Rotation.from_rotvec((0, 0, yaw)).as_quat(scalar_first=True),
        )
        self.box(
            mount,
            "terminal_foot",
            (-0.012, 0, 0.008),
            (0.129, 0.149, 0.016),
            "graphite",
            radius=0.005,
            solid=True,
        )
        self.box(
            mount,
            "terminal_foot_trim",
            (-0.012, 0, 0.015),
            (0.123, 0.141, 0.003),
            "frame",
            radius=0.001,
        )
        for i, (x, y) in enumerate(product((-0.060, 0.034), (-0.058, 0.058))):
            self.rod(
                mount,
                f"terminal_mount_screw_{i}",
                (x, y, 0.016),
                (x, y, 0.0174),
                0.0032,
                "fastener",
            )
        self.box(
            mount,
            "terminal_stem",
            (-0.042, 0, 0.114),
            (0.029, 0.048, 0.199),
            "graphite",
            radius=0.004,
            solid=True,
        )
        self.box(
            mount,
            "terminal_stem_inlay",
            (-0.055, 0, 0.131),
            (0.006, 0.029, 0.152),
            "frame",
            radius=0.0015,
        )
        self.box(
            mount,
            "terminal_neck",
            (-0.023, 0, 0.201),
            (0.039, 0.041, 0.036),
            "graphite",
            radius=0.003,
            solid=True,
        )
        self.rod(
            mount,
            "terminal_hinge",
            (-0.027, -0.031, 0.201),
            (-0.027, 0.031, 0.201),
            0.012,
            "frame",
        )
        right = (0, 1, 0)
        up = (-sin(angle), 0, cos(angle))
        display = mount.add_body(
            name="order_display",
            pos=(0, 0, 0.208),
            quat=Rotation.from_matrix(
                np.column_stack((right, up, np.cross(right, up)))
            ).as_quat(scalar_first=True),
        )
        self.box(
            display,
            "terminal_enclosure",
            (0, 0, -0.005),
            (0.194, 0.258, 0.025),
            "graphite",
            radius=0.005,
            solid=True,
        )
        self.box(
            display,
            "terminal_edge",
            (0, 0, 0.0075),
            (0.192, 0.256, 0.004),
            "frame",
            radius=0.0013,
        )
        self.box(
            display,
            "terminal_glass",
            (0, 0, 0.0098),
            (0.184, 0.246, 0.0026),
            "glass",
            radius=0.0007,
        )
        for i, x in enumerate(np.linspace(-0.043, 0.043, 8)):
            self.box(
                display,
                f"terminal_vent_{i}",
                (x, -0.093, -0.0175),
                (0.006, 0.015, 0.0011),
                "rubber_foot",
                radius=0.0002,
            )
        self.rod(
            display,
            "terminal_power",
            (0.080, -0.118, 0.0109),
            (0.080, -0.118, 0.012),
            0.0015,
            "power",
        )

    def scanner_dock(self, x, y, seat_height, quat):
        body = self.spec.worldbody.add_body(
            name="scanner_dock", pos=(x, y, TABLE_TOP), quat=quat
        )
        self.box(
            body,
            "scanner_base",
            (0, 0, seat_height / 2),
            (0.088, 0.106, seat_height),
            "graphite",
            radius=0.006,
            solid=True,
        )
        wall_height = 0.025
        center_z = seat_height + wall_height / 2
        for i, (pos, size) in enumerate(
            (
                ((-0.023, 0.008), (0.020, 0.066)),
                ((0.023, 0.008), (0.020, 0.066)),
                ((0, -0.017), (0.026, 0.016)),
                ((0, 0.034), (0.026, 0.014)),
            )
        ):
            self.box(
                body,
                f"scanner_socket_{i}",
                (*pos, center_z),
                (*size, wall_height),
                "rubber_foot",
                radius=0.0017,
                solid=True,
            )
        for i, (sx, sy) in enumerate(product((-0.036, 0.036), (-0.043, 0.043))):
            self.rod(
                body,
                f"scanner_dock_screw_{i}",
                (sx, sy, seat_height - 0.001),
                (sx, sy, seat_height + 0.0007),
                0.0028,
                "fastener",
            )
