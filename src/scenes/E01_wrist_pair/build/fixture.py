"""Read multipart, inlaid 3MFs in their local print coordinates (discard plate placement)."""

from xml.etree import ElementTree as ET
from zipfile import ZipFile

import mujoco as mj
import numpy as np


def printed(spec, body, file, label, origin, rotation):
    with ZipFile(file) as z:
        root = ET.fromstring(z.read("3D/3dmodel.model"))
    objects = {obj.get("id"): obj for obj in root.findall(".//{*}object")}
    item = next(obj for obj in objects.values() if obj.get("name") == label)
    meshes = [([], []) for _ in range(2)]
    for comp in item.findall(".//{*}component"):
        if comp.get("transform"):
            raise ValueError("Expected local print coordinates")
        part = objects[comp.get("objectid")]
        vertices, faces = meshes[int(part.get("pindex"))]
        start = len(vertices)
        vertices.extend(
            [
                [float(v[k]) for k in "xyz"]
                for v in (n.attrib for n in part.findall(".//{*}vertex"))
            ]
        )
        faces.extend(
            [
                [int(t.get(k)) + start for k in ("v1", "v2", "v3")]
                for t in part.findall(".//{*}triangle")
            ]
        )
    for ink, (verts, faces) in enumerate(meshes):
        if not verts:
            continue
        name = body.name + f"_part{ink}"
        points = (np.asarray(verts) @ np.asarray(rotation).T + origin) * 0.001
        spec.add_mesh(
            name=name,
            uservert=points.ravel(),
            userface=np.array(faces).ravel(),
            inertia=mj.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
        )
        body.add_geom(
            type=mj.mjtGeom.mjGEOM_MESH,
            meshname=name,
            rgba=[0.008 if ink else 0.97] * 3 + [1],
            contype=0,
            conaffinity=0,
            mass=0,
        )


def collision(body, pos, size, mass, kind=mj.mjtGeom.mjGEOM_BOX):
    body.add_geom(
        type=kind,
        pos=np.array(pos) * 0.001,
        size=np.array(size) * 0.001,
        group=3,
        contype=128,
        conaffinity=511,
        mass=mass,
    )


def set_home(scene, poses):
    for side, angles in poses.items():
        for joint, v in zip(
            (
                "shoulder_pitch",
                "shoulder_roll",
                "shoulder_yaw",
                "elbow",
                "wrist_roll",
                "wrist_yaw",
                "wrist_pitch",
            ),
            angles,
            strict=True,
        ):
            scene.home[scene.model.joint(side + "_" + joint + "_joint").qposadr[0]] = v
    scene.data.qpos[:] = scene.home
    scene.model.eq_data[scene.motion_eq, 0] = scene.home[scene.controlled_q]
    mj.mj_forward(scene.model, scene.data)
