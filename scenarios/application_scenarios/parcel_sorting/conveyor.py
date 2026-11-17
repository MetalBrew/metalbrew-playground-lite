from itertools import pairwise
from pathlib import Path

import mujoco
import numpy as np
import trimesh
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation

ASSETS = Path(__file__).resolve().parents[3] / "src/scenes/A03_parcel/assets"
SCALE = 0.0184
ROTATION = Rotation.from_euler("z", -30, degrees=True).as_matrix()
ORIGIN = np.array((25, 12, 38))
STRAIGHT = 80 * SCALE
RADIUS = 20 * SCALE
ARC = np.pi * RADIUS
RAMP_START = np.array((79.73551, 15, -0.5))
RAMP_END = np.array((-4.61552, 15, 30.20126))
RAMP_DELTA = RAMP_END - RAMP_START
RAMP = np.linalg.norm(RAMP_DELTA) * SCALE
LENGTH = STRAIGHT + ARC + RAMP
SPAWN_RANGE = (0.65, LENGTH - 0.65)


def world(points):
    return (np.asarray(points) + ORIGIN) @ ROTATION.T * SCALE


def path_pose(distance, lateral=0):
    if distance < STRAIGHT:
        point, direction = (distance / SCALE, -25, -0.5), (1, 0, 0)
    elif distance < STRAIGHT + ARC:
        angle = (distance - STRAIGHT) / RADIUS - np.pi / 2
        radius = RADIUS
        point = (
            80 + radius / SCALE * np.cos(angle),
            -5 + radius / SCALE * np.sin(angle),
            -0.5,
        )
        direction = (-np.sin(angle), np.cos(angle), 0)
    else:
        fraction = min((distance - STRAIGHT - ARC) / RAMP, 1)
        point = RAMP_START + RAMP_DELTA * fraction
        direction = RAMP_DELTA / np.linalg.norm(RAMP_DELTA)
    tangent = ROTATION @ direction
    side = np.cross((0, 0, 1), tangent)
    side /= np.linalg.norm(side)
    return world(point) + side * lateral, np.column_stack(
        (tangent, side, np.cross(tangent, side))
    )


def convex_patches(triangles):
    groups = [np.unique(triangle[:, :2].round(7), axis=0) for triangle in triangles]
    areas = [ConvexHull(points).volume for points in groups]
    changed = True
    while changed:
        changed = False
        for i in range(len(groups)):
            for j in range(i + 1, len(groups)):
                points = np.unique(np.vstack((groups[i], groups[j])), axis=0)
                if len(points) > len(groups[i]) + len(groups[j]) - 2:
                    continue
                hull = ConvexHull(points)
                if abs(hull.volume - areas[i] - areas[j]) > 1e-8:
                    continue
                groups[i] = points[hull.vertices]
                areas[i] += areas[j]
                del groups[j], areas[j]
                changed = True
                break
            if changed:
                break
    return groups


def add_conveyor(spec):
    for name, rgba, metallic, roughness in (
        ("belt", (0.045, 0.05, 0.055, 1), 0.0, 0.9),
        ("metal", (0.55, 0.58, 0.61, 1), 0.8, 0.38),
        ("paint", (0.08, 0.26, 0.58, 1), 0.2, 0.22),
    ):
        spec.add_material(
            name=f"conveyor_{name}", rgba=rgba, metallic=metallic, roughness=roughness
        )
        visual = trimesh.load_mesh(
            ASSETS / f"{name}.obj", process=False, maintain_order=True
        )
        spec.add_mesh(
            name=f"conveyor_{name}",
            uservert=visual.vertices.ravel(),
            userface=visual.faces.ravel(),
            usernormal=visual.vertex_normals.ravel(),
            maxhullvert=32,
        )
        spec.worldbody.add_geom(
            name=f"conveyor_{name}",
            type=mujoco.mjtGeom.mjGEOM_MESH,
            meshname=f"conveyor_{name}",
            material=f"conveyor_{name}",
            contype=0,
            conaffinity=0,
            group=1,
            mass=0,
        )
    belts = []
    directions = []
    collision = {
        "contype": 256,
        "conaffinity": 192,
        "group": 3,
        "condim": 4,
        "friction": (0.55, 0.003, 0.0001),
        "solref": (0.006, 1),
        "solimp": (0.99, 0.9999, 0.0001, 0.5, 2),
    }

    def mesh(name, points, *, belt=False, direction=None):
        spec.add_mesh(
            name=name, uservert=np.asarray(points).ravel(), maxhullvert=len(points)
        )
        spec.worldbody.add_geom(
            name=name,
            type=mujoco.mjtGeom.mjGEOM_MESH,
            meshname=name,
            surfacevel=(1, 0, 0, 0, 0, 0) if belt else (0,) * 6,
            **{**collision, "friction": (1.5, 0.005, 0.0001)} if belt else collision,
        )
        if belt:
            belts.append(name)
            directions.append(direction)

    def box(name, center, size, *, rotation=None, belt=False, direction=None):
        rotation = np.eye(3) if rotation is None else rotation
        quaternion = np.zeros(4)
        mujoco.mju_mat2Quat(quaternion, (ROTATION @ rotation).ravel())
        spec.worldbody.add_geom(
            name=name,
            type=mujoco.mjtGeom.mjGEOM_BOX,
            pos=world(center),
            size=np.asarray(size) * SCALE,
            quat=quaternion,
            surfacevel=(1, 0, 0, 0, 0, 0) if belt else (0,) * 6,
            **{**collision, "friction": (1.5, 0.005, 0.0001)} if belt else collision,
        )
        if belt:
            belts.append(name)
            directions.append(direction)

    box("belt", (40, -25, -1.25), (40, 15, 0.75), belt=True, direction=ROTATION[:, 0])
    angles = np.linspace(-np.pi / 2, np.pi / 2, 25)
    for i, (a, b) in enumerate(pairwise(angles)):
        points = [
            (80 + radius * np.cos(angle), -5 + radius * np.sin(angle), z)
            for z in (-2, -0.5)
            for radius, angle in ((5, a), (35, a), (35, b), (5, b))
        ]
        mesh(f"belt_curve_{i:02}", world(points), belt=True)
        for label, lower, upper in (("outer", 35, 37), ("inner", 3, 5)):
            points = [
                (80 + radius * np.cos(angle), -5 + radius * np.sin(angle), z)
                for z in (-3, 3)
                for radius, angle in ((lower, a), (upper, a), (upper, b), (lower, b))
            ]
            mesh(f"rail_curve_{label}_{i:02}", world(points))
    belt = trimesh.load_mesh(ASSETS / "belt.obj", process=True)
    raw = belt.vertices @ ROTATION / SCALE - ORIGIN
    ramp = (raw[:, 0] <= 79.736) & (raw[:, 1] >= -0.001) & (raw[:, 1] <= 30.001)
    mesh(
        "belt_ramp",
        belt.vertices[ramp],
        belt=True,
        direction=ROTATION @ (RAMP_DELTA / np.linalg.norm(RAMP_DELTA)),
    )
    platform = trimesh.util.concatenate(
        [
            trimesh.load_mesh(ASSETS / f"{part}.obj", process=True)
            for part in ("metal", "paint")
        ]
    )
    if not isinstance(platform, trimesh.Trimesh):
        raise TypeError("传送带平台必须是三角网格")
    platform.merge_vertices()
    height = world((0, 0, 1))[2]
    triangles = platform.triangles
    top = np.all(np.abs(triangles[:, :, 2] - height) < 1e-6, axis=1)
    for i, polygon in enumerate(convex_patches(triangles[top])):
        points = np.vstack(
            (
                np.column_stack((polygon, np.full(len(polygon), height))),
                np.column_stack((polygon, np.full(len(polygon), height - 0.06))),
            )
        )
        mesh(f"table_{i:02}", points)
    rail = 0
    for faces, normal in zip(platform.facets, platform.facets_normal, strict=True):
        triangles = platform.triangles[faces]
        raw = triangles.reshape(-1, 3) @ ROTATION / SCALE - ORIGIN
        wall = abs(normal[2]) < 0.1 and raw[:, 2].max() > 2 and raw[:, 0].max() <= 80.5
        incline = 0.1 < normal[2] < 0.999 and raw[:, 2].max() <= 3.01
        if raw[:, 2].min() < -3.01 or not (wall or incline):
            continue
        u = np.cross(normal, (0, 0, 1))
        u /= np.linalg.norm(u)
        basis = np.column_stack((u, np.cross(normal, u), normal))
        local = triangles @ basis
        depth = local[0, 0, 2]
        for polygon in convex_patches(local):
            points = np.vstack(
                [
                    np.column_stack((polygon, np.full(len(polygon), depth + offset)))
                    @ basis.T
                    for offset in (-0.0015, 0.0015)
                ]
            )
            mesh(f"rail_{rail:03}", points)
            rail += 1
    return belts, directions


def surface_fields(model, data, belts, directions):
    fields = np.zeros((len(belts), 6))
    center = world((80, -5, -0.5))
    for i, (geom, direction) in enumerate(zip(belts, directions, strict=True)):
        rotation = data.geom_xmat[geom].reshape(3, 3)
        if direction is None:
            omega = np.array((0, 0, 1 / RADIUS))
            fields[i, :3] = rotation.T @ np.cross(omega, data.geom_xpos[geom] - center)
            fields[i, 3:] = rotation.T @ omega
        else:
            fields[i, :3] = rotation.T @ direction
    return fields
