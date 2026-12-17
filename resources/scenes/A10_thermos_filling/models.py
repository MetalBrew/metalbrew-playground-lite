import gzip
import json
from itertools import pairwise
from pathlib import Path

import mujoco
import numpy as np
from PIL import Image, ImageDraw

ASSETS = Path(__file__).with_name("assets")
MATERIALS = {
    "default": ((0.046, 0.24, 0.17, 1), 0.40, 0.42),
    "darker_plastic": ((0.024, 0.066, 0.054, 1), 0, 0.62),
    "plastic": ((0.105, 0.14, 0.141, 1), 0, 0.48),
    "metal_top": ((0.72, 0.78, 0.80, 1), 0.76, 0.27),
    "metal_top_bottle": ((0.68, 0.74, 0.77, 1), 0.75, 0.27),
    "Material": ((0.70, 0.74, 0.76, 1), 0.82, 0.25),
    "Material.001": ((0.72, 0.77, 0.80, 1), 0.82, 0.19),
    "pp": ((0.83, 0.86, 0.78, 1), 0, 0.43),
    "pp_grip": ((0.32, 0.53, 0.41, 1), 0, 0.4),
    "rubber": ((0.047, 0.069, 0.075, 1), 0, 0.72),
    "teal": ((0.10, 0.34, 0.36, 1), 0.09, 0.43),
    "copper": ((0.56, 0.38, 0.18, 1), 0.70, 0.30),
    "wall": ((0.43, 0.51, 0.53, 1), 0.06, 0.58),
    "plate": ((0.89, 0.89, 0.81, 1), 0, 0.43),
    "recess": ((0.22, 0.29, 0.29, 1), 0, 0.55),
    "flow_led": ((0.21, 0.76, 0.94, 1), 0, 0.27),
    "heat_led": ((0.99, 0.51, 0.18, 1), 0, 0.28),
    "ink": ((0.07, 0.10, 0.11, 1), 0, 0.65),
}
CONTACT = {
    "group": 3,
    "contype": 256,
    "conaffinity": 511,
    "condim": 4,
    "friction": (0.75, 0.008, 0.0005),
    "solref": (0.006, 1),
    "mass": 0,
}
VISUAL = {"contype": 0, "conaffinity": 0, "mass": 0}
STOPPER_RIM = 0.014
STOPPER_TOP_SCALE = 2.75


def lid_texture(spec, name, pixels, metallic, roughness):
    height, width, _ = pixels.shape
    spec.add_texture(
        name=name,
        type=mujoco.mjtTexture.mjTEXTURE_2D,
        width=width,
        height=height,
        nchannel=3,
        data=pixels.ravel(),
    )
    material = spec.add_material(
        name=name, rgba=(1, 1, 1, 1), metallic=metallic, roughness=roughness
    )
    material.textures = ["", name, *([""] * 8)]


def lid_artwork(spec):
    for name, base, ring_color, ink, metallic in (
        ("stopper_top", "#3c4c49", "#647a70", "#ffdf91", 0.05),
        ("cup_top", "#b3c0bf", "#d9e3df", "#084943", 0.65),
    ):
        image = Image.new("RGB", (256, 256), base)
        draw = ImageDraw.Draw(image)
        draw.ellipse((31, 31, 225, 225), outline=ring_color, width=3)
        draw.arc((60, 60, 196, 196), 231, 330, fill=ink, width=12)
        draw.polygon(((188, 108), (201, 79), (171, 86)), fill=ink)
        draw.rounded_rectangle((107, 159, 147, 173), 7, fill=ink)
        lid_texture(spec, name, np.asarray(image), metallic, 0.48)

    side = Image.new("RGB", (256, 128), "#24664f")
    draw = ImageDraw.Draw(side)
    draw.rectangle((0, 27, 255, 30), fill="#81aa94")
    draw.rounded_rectangle((146, 34, 155, 76), 4, fill="#e7c974")
    draw.rounded_rectangle((160, 34, 166, 57), 3, fill="#c7d6b0")
    lid_texture(spec, "cup_side", np.asarray(side), 0.22, 0.43)


def lid_mesh(spec, name, vertices, faces, material):
    points = np.asarray(vertices)
    faces = np.asarray(faces)
    if name == "stopper/plastic":
        points[:, 2] += np.maximum(0, points[:, 2] - STOPPER_RIM) * (
            STOPPER_TOP_SCALE - 1
        )
        uv = points[:, :2] / 0.043 + 0.5
        return mesh(spec, name, points, faces, uv, faces), "stopper_top"
    if name == "cup/metal_top":
        uv = points[:, :2] / 0.042 + 0.5
        return mesh(spec, name, points, faces, uv, faces), "cup_top"
    if name == "cup/default":
        u = np.arctan2(points[:, 1], points[:, 0]) / (2 * np.pi) + 0.5
        uv = np.column_stack((u, np.clip(points[:, 2] / 0.037, 0, 1)))[faces]
        wrap = np.ptp(uv[:, :, 0], axis=1) > 0.5
        uv[:, :, 0] += wrap[:, None] & (uv[:, :, 0] < 0.5)
        uv_faces = np.arange(uv.shape[0] * 3).reshape(-1, 3)
        return mesh(spec, name, points, faces, uv.reshape(-1, 2), uv_faces), "cup_side"
    return mesh(spec, name, points, faces), material


def assets(spec):
    for name, (color, metallic, roughness) in MATERIALS.items():
        spec.add_material(name=name, rgba=color, metallic=metallic, roughness=roughness)
    lid_artwork(spec)
    parts = {}
    for source in ("bottle", "tap"):
        with gzip.open(ASSETS / f"{source}.json.gz", "rt") as file:
            for name, data in json.load(file).items():
                part, material = name.split("/")
                model, material = lid_mesh(
                    spec, name, data["vertices"], data["faces"], material
                )
                parts.setdefault(part, []).append((model, material))
    return parts


def mesh(spec, name, points, faces, uv=None, uv_faces=None):
    mapping = (
        {}
        if uv is None
        else {
            "usertexcoord": np.asarray(uv).ravel(),
            "userfacetexcoord": np.asarray(uv_faces).ravel(),
        }
    )
    spec.add_mesh(
        name=name,
        uservert=np.asarray(points).ravel(),
        userface=np.asarray(faces).ravel(),
        inertia=mujoco.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
        **mapping,
    )
    return name


def imported(body, parts, *keys):
    for part in keys:
        for model, material in parts[part]:
            body.add_geom(
                type=mujoco.mjtGeom.mjGEOM_MESH,
                meshname=model,
                material=material,
                **VISUAL,
            )


def primitive(body, kind, position, size, material=None, **kwargs):
    properties = VISUAL if material else CONTACT
    return body.add_geom(
        type=kind,
        pos=position,
        size=size,
        **(properties | ({"material": material} if material else {}) | kwargs),
    )


def box(body, position, dims, material=None, **kwargs):
    return primitive(
        body,
        mujoco.mjtGeom.mjGEOM_BOX,
        position,
        np.asarray(dims) / 2,
        material,
        **kwargs,
    )


def cylinder(body, position, radius, length, material=None, **kwargs):
    return primitive(
        body,
        mujoco.mjtGeom.mjGEOM_CYLINDER,
        position,
        (radius, length / 2),
        material,
        **kwargs,
    )


def ball(body, position, radius, material, **kwargs):
    return primitive(
        body,
        mujoco.mjtGeom.mjGEOM_SPHERE,
        position,
        (radius,),
        material,
        **kwargs,
    )


def ring(spec, body, name, profile, material, *, points=64):
    angle = np.arange(points) * (2 * np.pi / points)
    vertices = [
        (r * c, r * s, z)
        for r, z in profile
        for c, s in zip(np.cos(angle), np.sin(angle))
    ]
    faces = []
    for level in range(len(profile)):
        for i in range(points):
            a, b = level * points + i, level * points + (i + 1) % points
            c, d = (a + points) % len(vertices), (b + points) % len(vertices)
            faces.extend(((a, b, d), (a, d, c)))
    body.add_geom(
        type=mujoco.mjtGeom.mjGEOM_MESH,
        meshname=mesh(spec, name, vertices, faces),
        material=material,
        **VISUAL,
    )


def hollow(spec, body, name, profile, thickness, count):
    faces = (
        (0, 2, 1),
        (0, 3, 2),
        (4, 5, 6),
        (4, 6, 7),
        (0, 1, 5),
        (0, 5, 4),
        (1, 2, 6),
        (1, 6, 5),
        (2, 3, 7),
        (2, 7, 6),
        (3, 0, 4),
        (3, 4, 7),
    )
    for level, ((radius0, z0), (radius1, z1)) in enumerate(pairwise(profile)):
        for i in range(count):
            angles = (2 * np.pi * i / count, 2 * np.pi * (i + 1) / count)
            x, y = np.cos(angles), np.sin(angles)
            corners = [
                (r * x[j], r * y[j], z)
                for radius, z in ((radius0, z0), (radius1, z1))
                for r, j in (
                    (radius, 0),
                    (radius + thickness, 0),
                    (radius + thickness, 1),
                    (radius, 1),
                )
            ]
            body.add_geom(
                type=mujoco.mjtGeom.mjGEOM_MESH,
                meshname=mesh(spec, f"{name}_{level}_{i}", corners, faces),
                **CONTACT,
            )
