from math import cos

import mujoco
import numpy as np
from scipy.spatial.transform import Rotation

from .mesh_geometry import beveled_mesh
from .worktable import TABLE_TOP

VISUAL = {"contype": 0, "conaffinity": 0, "mass": 0}
CONTACT = {
    "group": 3,
    "contype": 128,
    "conaffinity": 511,
    "condim": 4,
    "friction": (1.04, 0.011, 0.0005),
    "solref": (0.006, 1),
}
BASKET = (0.504, -0.228, TABLE_TOP)
BASKET_BOTTOM = (0.105, 0.145)
BASKET_OPENING = (0.119, 0.161)
BASKET_RIM = 0.105
BASKET_FINISHES = {
    "rubber_foot": ((0.046, 0.066, 0.074, 1), 0.02, 0.86),
    "basket_hdpe": ((0.068, 0.34, 0.27, 1), 0.06, 0.48),
    "basket_rim": ((0.044, 0.27, 0.22, 1), 0.04, 0.43),
    "handle": ((0.072, 0.14, 0.135, 1), 0.22, 0.40),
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


class BasketModel:
    def __init__(self, spec, finishes=BASKET_FINISHES):
        self.spec = spec
        self.meshes = {}
        for name, (rgba, metallic, roughness) in finishes.items():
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
