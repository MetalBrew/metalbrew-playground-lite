"""Desk millwork, sewn covers and turned parts. Dimensions in mm until export."""

from math import cos, pi, sin

import mujoco as mj
import numpy as np


def metres(x):
    return np.asarray(x) * 0.001


def yaw(a):
    return (cos(a / 2), 0, 0, sin(a / 2))


def contact(body, pos, size, mass=0, friction=0.65, angle=0):
    cylinder = len(size) == 2
    body.add_geom(
        pos=metres(pos),
        quat=yaw(angle),
        type=mj.mjtGeom.mjGEOM_CYLINDER if cylinder else mj.mjtGeom.mjGEOM_BOX,
        size=metres((*size, 0) if cylinder else size) / 2,
        mass=mass / 1000,
        group=3,
        contype=128 if mass else 256,
        conaffinity=511,
        condim=4,
        friction=(friction, 0.002, 0.0001),
        solref=(0.005, 1),
        solimp=(0.98, 0.995, 0.0005, 0.5, 2),
    )


def contour(x, y, r, n=6):
    a = np.arange(4)[:, None] * pi / 2 + np.linspace(0, pi / 2, n)
    centers = np.array(((1, 1), (-1, 1), (-1, -1), (1, -1))) * (
        np.array((x, y)) / 2 - r
    )
    return (
        centers[:, None, :] + r * np.stack((np.cos(a), np.sin(a)), axis=-1)
    ).reshape(-1, 2)


class Studio:
    def __init__(self, spec):
        self.spec = spec
        self.meshes = {}

    def finish(self, name, color, rough=0.55, metal=0, image=None):
        rgba = [int(color[i : i + 2], 16) / 255 for i in (0, 2, 4)] + [1]
        mat = self.spec.add_material(
            name=name, rgba=rgba, roughness=rough, metallic=metal
        )
        if image:
            texture = self.spec.add_texture(
                name=name,
                type=mj.mjtTexture.mjTEXTURE_2D,
                width=image.width,
                height=image.height,
                nchannel=3,
            )
            texture.data = image.tobytes()
            mat.textures = ["", name, *([""] * 8)]

    def loft(
        self,
        body,
        pos,
        finish,
        key,
        sections,
        quat=(1, 0, 0, 0),
        *,
        closed=False,
        uv=False,
    ):
        """Join successive cross sections, with an optional return wall for hollow parts."""
        if key not in self.meshes:
            rings = [np.column_stack((xy, np.full(len(xy), z))) for z, xy in sections]
            n = len(rings[0])
            vertices = np.vstack(rings)
            faces = []
            for i in range(len(rings) if closed else len(rings) - 1):
                a, b = i * n, ((i + 1) % len(rings)) * n
                for j in range(n):
                    k = (j + 1) % n
                    faces.extend(((a + j, a + k, b + k), (a + j, b + k, b + j)))
            if not closed:
                top = len(vertices) - n
                for j in range(1, n - 1):
                    faces.extend(((0, j + 1, j), (top, top + j, top + j + 1)))
            options = {}
            if uv:
                xy = vertices[:, :2]
                if uv is True:
                    coords = xy / np.ptp(xy, axis=0)
                else:
                    coords = (xy + uv) / (105, 300)
                options["usertexcoord"] = (coords * (1, -1) + 0.5).ravel()
            mesh = f"desk_{len(self.meshes)}"
            self.spec.add_mesh(
                name=mesh,
                uservert=metres(vertices).ravel(),
                userface=np.ravel(faces),
                inertia=mj.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
                **options,
            )
            self.meshes[key] = mesh
        body.add_geom(
            type=mj.mjtGeom.mjGEOM_MESH,
            meshname=self.meshes[key],
            pos=metres(pos),
            material=finish,
            quat=quat,
            contype=0,
            conaffinity=0,
            mass=0,
        )

    def shell(self, body, pos, size, r, finish, quat=(1, 0, 0, 0), *, uv=False):
        x, y, h = size
        b = min(h * 0.35, r * 0.65, 1.8)
        levels = [(-h / 2, b), (-h / 2 + b, 0), (h / 2 - b, 0), (h / 2, b)]
        self.loft(
            body,
            pos,
            finish,
            (size, r, uv),
            ((z, contour(x - 2 * d, y - 2 * d, r - d)) for z, d in levels),
            quat,
            uv=uv,
        )

    def turn(self, body, pos, profile, finish, quat=(1, 0, 0, 0), *, closed=False):
        a = np.arange(48) * (2 * pi / 48)
        unit = np.column_stack((np.cos(a), np.sin(a)))
        self.loft(
            body,
            pos,
            finish,
            (tuple(profile), closed),
            ((z, unit * r) for r, z in profile),
            quat,
            closed=closed,
        )
