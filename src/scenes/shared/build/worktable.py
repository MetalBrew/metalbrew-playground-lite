from functools import cache
from typing import Literal

import mujoco
import numpy as np

TABLE_CENTER = (0.49, 0.0)
TABLE_HALF_SIZE = (0.41, 0.625, 0.025)
TABLE_TOP = 0.74
TABLE_CORNER_RADIUS = 0.018
TABLE_X = tuple(TABLE_CENTER[0] + sign * TABLE_HALF_SIZE[0] for sign in (-1, 1))
TABLE_Y = tuple(TABLE_CENTER[1] + sign * TABLE_HALF_SIZE[1] for sign in (-1, 1))
TABLE_CONTACT = {
    "friction": (0.8, 0.01, 0.001),
    "condim": 4,
    "solref": (0.006, 1),
    "solimp": (0.9, 0.95, 0.001, 0.5, 2),
    "contype": 256,
    "conaffinity": 511,
}
TableFinish = Literal["wood", "light_gray"]
UV_SCALE = (0.7, 0.47)
CORNER_SEGMENTS = 8


@cache
def outline():
    x, y, _ = TABLE_HALF_SIZE
    radius = TABLE_CORNER_RADIUS
    angles = np.linspace(0, np.pi / 2, CORNER_SEGMENTS + 1)
    angles = np.concatenate([angles + i * np.pi / 2 for i in range(4)])
    normals = np.column_stack((np.cos(angles), np.sin(angles)))
    centers = np.repeat(
        np.array(((1, 1), (-1, 1), (-1, -1), (1, -1))) * (x - radius, y - radius),
        CORNER_SEGMENTS + 1,
        axis=0,
    )
    return centers + radius * normals, normals


def texture_uv(xy, tile):
    x, y = xy.T
    return np.column_stack((0.5 + y * UV_SCALE[0], 0.75 - tile / 2 - x * UV_SCALE[1]))


@cache
def slab_mesh():
    xy, outward = outline()
    n = len(xy)
    z = TABLE_HALF_SIZE[2]
    top = np.column_stack((xy, np.full(n, z)))
    bottom = np.column_stack((xy, np.full(n, -z)))
    vertices = np.vstack((top, bottom, top, bottom))
    top_uv = texture_uv(xy, 0)
    uv = np.vstack(
        (
            top_uv,
            texture_uv(xy, 1),
            top_uv,
            texture_uv(xy + outward * 2 * z, 0),
        )
    )
    side_normals = np.column_stack((outward, np.zeros(n)))
    normals = np.vstack(
        (
            np.tile((0, 0, 1), (n, 1)),
            np.tile((0, 0, -1), (n, 1)),
            side_normals,
            side_normals,
        )
    )
    faces = []
    for i in range(1, n - 1):
        faces.extend(((0, i, i + 1), (n, n + i + 1, n + i)))
    for i in range(n):
        j = (i + 1) % n
        a, b = 2 * n + i, 2 * n + j
        faces.extend(((a, a + n, b + n), (a, b + n, b)))
    return {
        "uservert": vertices.ravel(),
        "userface": np.ravel(faces),
        "usertexcoord": uv.ravel(),
        "usernormal": normals.ravel(),
    }


def add_worktable(
    spec, finish: TableFinish, *, offset=(0, 0, 0), contact=TABLE_CONTACT
):
    x, y = np.add(TABLE_CENTER, offset[:2])
    floor = offset[2]
    center_z = floor + TABLE_TOP - TABLE_HALF_SIZE[2]
    leg_half_height = TABLE_TOP / 2 - TABLE_HALF_SIZE[2]
    slab = f"worktable_{finish}"
    color, roughness = {
        "wood": ((0.60, 0.44, 0.31, 1), 0.56),
        "light_gray": ((0.45, 0.47, 0.49, 1), 0.43),
    }[finish]
    spec.add_material(name=slab, rgba=color, metallic=0, roughness=roughness)
    spec.add_material(
        name="worktable_legs", rgba=(0.15, 0.19, 0.24, 1), metallic=0.2, roughness=0.64
    )
    spec.worldbody.add_geom(
        name="tabletop",
        type=mujoco.mjtGeom.mjGEOM_BOX,
        pos=(x, y, center_z),
        size=TABLE_HALF_SIZE,
        group=3,
        **contact,
    )
    for i, (dx, dy) in enumerate(
        ((-0.35, -0.565), (0.35, -0.565), (-0.35, 0.565), (0.35, 0.565))
    ):
        spec.worldbody.add_geom(
            name=f"table_leg{i}",
            type=mujoco.mjtGeom.mjGEOM_CYLINDER,
            pos=(x + dx, y + dy, floor + leg_half_height),
            size=(0.022, leg_half_height),
            material="worktable_legs",
            **contact,
        )
    spec.add_mesh(name="worktable_slab", **slab_mesh())
    spec.worldbody.add_geom(
        name="worktable_surface",
        type=mujoco.mjtGeom.mjGEOM_MESH,
        pos=(x, y, center_z),
        meshname="worktable_slab",
        material=slab,
        contype=0,
        conaffinity=0,
    )
