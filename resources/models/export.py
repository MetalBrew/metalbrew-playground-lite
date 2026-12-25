import argparse
import json
import subprocess
import sys
from functools import cache
from hashlib import sha256
from importlib import import_module
from pathlib import Path
from shutil import copyfile

import mujoco
import numpy as np
import trimesh
from PIL import Image
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation
from trimesh.visual import TextureVisuals
from trimesh.visual.material import PBRMaterial

from core.process import ROBOT_ROOT
from core.robots import semi_lv1
from playground_lite.resources.models.gains import sim_gains
from playground_lite.src.scenes.shared.build.references import bindings
from playground_lite.src.scenes.shared.build.robot.scene import RobotScene

from .pack import HAND_MODEL, PUBLIC, ROOT, SCENES, pack_scenes, runtime
from .robot_visuals import REFERENCE_MODEL, share_robot_visuals, validate_robot

AXES = np.array(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))


def transform(position, rotation):
    matrix = np.eye(4)
    matrix[:3, :3] = np.asarray(rotation).reshape(3, 3)
    matrix[:3, 3] = position
    return matrix


def material(model, material_id, rgba):
    texture = None
    name = "surface"
    metallic, roughness = 0.6, 0.4
    emission = 0.0
    if material_id >= 0:
        name = model.material(material_id).name
        metallic = max(float(model.mat_metallic[material_id]), 0.05)
        roughness = float(model.mat_roughness[material_id])
        if roughness < 0:
            roughness = 0.6 - float(model.mat_shininess[material_id]) * 0.3
        emission = float(model.mat_emission[material_id])
        texture_id = int(model.mat_texid[material_id, 1])
        if texture_id >= 0 and model.tex_type[texture_id] == 0:
            width, height, channels = (
                int(model.tex_width[texture_id]),
                int(model.tex_height[texture_id]),
                int(model.tex_nchannel[texture_id]),
            )
            address = int(model.tex_adr[texture_id])
            pixels = model.tex_data[
                address : address + width * height * channels
            ].reshape(height, width, channels)
            texture = Image.fromarray(pixels[:, :, :3])
    return PBRMaterial(
        name=name,
        baseColorFactor=np.clip(np.asarray(rgba) * 255, 0, 255).astype(np.uint8),
        baseColorTexture=texture,
        metallicFactor=metallic,
        roughnessFactor=roughness,
        emissiveFactor=(np.asarray(rgba[:3]) * emission).tolist(),
        alphaMode="BLEND" if rgba[3] < 1 else "OPAQUE",
        doubleSided=rgba[3] < 1,
    )


def mesh_geometry(model, mesh_id):
    start = int(model.mesh_vertadr[mesh_id])
    vertices = model.mesh_vert[start : start + model.mesh_vertnum[mesh_id]]
    start = int(model.mesh_faceadr[mesh_id])
    faces = model.mesh_face[start : start + model.mesh_facenum[mesh_id]]
    texture_faces = model.mesh_facetexcoord[start : start + len(faces)]
    normal_faces = model.mesh_facenormal[start : start + len(faces)]
    has_uv = model.mesh_texcoordnum[mesh_id] > 0
    attributes = [vertices[faces].reshape(-1, 3)]
    normal_start = int(model.mesh_normaladr[mesh_id])
    attributes.append(model.mesh_normal[normal_start + normal_faces].reshape(-1, 3))
    if has_uv:
        uv_start = int(model.mesh_texcoordadr[mesh_id])
        attributes.append(model.mesh_texcoord[uv_start + texture_faces].reshape(-1, 2))
    unique, indices = np.unique(
        np.column_stack(attributes), axis=0, return_inverse=True
    )
    mesh = trimesh.Trimesh(
        vertices=unique[:, :3],
        faces=indices.reshape(-1, 3),
        vertex_normals=unique[:, 3:6],
        process=False,
    )
    if has_uv:
        mesh.visual = TextureVisuals(uv=unique[:, 6:8])
    return mesh


def texture_uv(model, material_id, uv, size=None):
    coordinates = np.array(uv, copy=True)
    repeat = model.mat_texrepeat[material_id]
    repeat = np.where(repeat > 0, repeat, 1.0)
    if size is not None and model.mat_texuniform[material_id]:
        repeat = repeat * np.where(size[:2] > 0, size[:2], 1.0)
    coordinates *= repeat
    coordinates[:, 1] = 1.0 - coordinates[:, 1]
    return coordinates


def box_atlas_uv(normals, uv, atlas):
    columns, rows, tile, gutter = atlas
    axis = np.argmax(np.abs(normals), axis=1)
    face = 2 * axis + (normals[np.arange(len(normals)), axis] > 0)
    uv = uv * (tile - 2 * gutter) + gutter
    uv[:, 0] = (uv[:, 0] + (face % columns) * tile) / (columns * tile)
    uv[:, 1] = 1 - (uv[:, 1] + (face // columns) * tile) / (rows * tile)
    return uv


def primitive(model, geom):
    kind = model.geom_type[geom]
    size = model.geom_size[geom]
    if kind == mujoco.mjtGeom.mjGEOM_BOX:
        mesh = trimesh.creation.box(extents=size * 2)
        normals = np.repeat(mesh.face_normals, 3, axis=0)
        mesh.unmerge_vertices()
        mesh.vertex_normals = normals
        local = mesh.vertices / size
        uv = np.column_stack(((local[:, 0] + 1) / 2, (1 - local[:, 2]) / 2))
        side = np.abs(normals[:, 0]) > 0.5
        uv[side, 0] = (local[side, 1] + 1) / 2
        top = np.abs(normals[:, 2]) > 0.5
        uv[top, 1] = (1 - local[top, 1]) / 2
        mesh.visual = TextureVisuals(uv=uv)
        return mesh
    if kind == mujoco.mjtGeom.mjGEOM_SPHERE:
        return trimesh.creation.icosphere(subdivisions=2, radius=size[0])
    if kind == mujoco.mjtGeom.mjGEOM_ELLIPSOID:
        mesh = trimesh.creation.icosphere(subdivisions=2)
        mesh.apply_scale(size)
        return mesh
    if kind == mujoco.mjtGeom.mjGEOM_CYLINDER:
        return trimesh.creation.cylinder(
            radius=size[0], height=2 * size[1], sections=24
        )
    if kind == mujoco.mjtGeom.mjGEOM_CAPSULE:
        return trimesh.creation.capsule(
            radius=size[0], height=2 * size[1], count=(8, 12)
        )
    if kind == mujoco.mjtGeom.mjGEOM_HFIELD:
        field = model.geom_dataid[geom]
        rows, cols = int(model.hfield_nrow[field]), int(model.hfield_ncol[field])
        x, y, z, base = model.hfield_size[field]
        address = int(model.hfield_adr[field])
        xx, yy = np.meshgrid(np.linspace(-x, x, cols), np.linspace(-y, y, rows))
        vertices = np.column_stack(
            (
                xx.ravel(),
                yy.ravel(),
                model.hfield_data[address : address + rows * cols] * z,
            )
        )
        a = (np.arange(rows - 1)[:, None] * cols + np.arange(cols - 1)).ravel()
        faces = np.vstack(
            (
                np.column_stack((a, a + 1, a + cols + 1)),
                np.column_stack((a, a + cols + 1, a + cols)),
            )
        )
        boundary = np.concatenate(
            (
                np.arange(cols),
                np.arange(2 * cols - 1, rows * cols, cols),
                np.arange(rows * cols - 2, (rows - 1) * cols - 1, -1),
                np.arange((rows - 2) * cols, 0, -cols),
            )
        )
        bottom = vertices[boundary].copy()
        bottom[:, 2] = -base
        center = len(vertices) + len(bottom)
        lower = len(vertices) + np.arange(len(boundary))
        following = np.roll(np.arange(len(boundary)), -1)
        vertices = np.vstack((vertices, bottom, (0, 0, -base)))
        faces = np.vstack(
            (
                faces,
                np.column_stack((boundary, lower, lower[following])),
                np.column_stack((boundary, lower[following], boundary[following])),
                np.column_stack((lower, np.full(len(lower), center), lower[following])),
            )
        )
        return trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
    raise ValueError(f"Unsupported visible geometry: {kind}")


def export_scene(scene, name):
    model, data = scene.model, scene.data
    mujoco.mj_forward(model, data)
    output = trimesh.Scene(base_frame="world")
    output.graph.update(frame_to="mujoco", matrix=AXES)
    geometry_cache, materials = {}, {}
    box_atlases = getattr(scene, "box_texture_atlases", {})
    hidden_bodies = set(scene.hidden_bodies)
    for body in range(1, model.nbody):
        if model.body_parentid[body] in hidden_bodies:
            hidden_bodies.add(body)
    robot_root = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "base_link")
    while robot_root > 0 and model.body_parentid[robot_root]:
        robot_root = int(model.body_parentid[robot_root])
    robot_bodies = set()
    for body in range(model.nbody):
        if body == robot_root or int(model.body_parentid[body]) in robot_bodies:
            robot_bodies.add(body)
        output.graph.update(
            frame_to=f"body_{body}",
            frame_from="mujoco",
            matrix=transform(data.xpos[body], data.xmat[body]),
            metadata={
                "mujoco_body": body,
                "name": model.body(body).name,
                "robot": body in robot_bodies,
            },
        )
    for geom in range(model.ngeom):
        kind = model.geom_type[geom]
        if (
            model.geom_group[geom] >= 3
            or kind == mujoco.mjtGeom.mjGEOM_PLANE
            or model.geom_rgba[geom, 3] == 0
        ):
            continue
        body = int(model.geom_bodyid[geom])
        if (
            body in hidden_bodies
            or data.xpos[body, 2] < -0.2
            or model.geom(geom).name in scene.hidden_geoms
        ):
            continue
        material_id = int(model.geom_matid[geom])
        rgba = (
            model.mat_rgba[material_id] if material_id >= 0 else model.geom_rgba[geom]
        )
        material_key = (material_id, tuple(rgba))
        if material_key not in materials:
            materials[material_key] = material(model, material_id, rgba)
        atlas = box_atlases.get(model.geom(geom).name)
        key = (
            int(kind),
            int(model.geom_dataid[geom]),
            tuple(model.geom_size[geom]) if kind != mujoco.mjtGeom.mjGEOM_MESH else (),
            material_key,
            atlas,
        )
        if key not in geometry_cache:
            mesh = (
                mesh_geometry(model, int(model.geom_dataid[geom]))
                if kind == mujoco.mjtGeom.mjGEOM_MESH
                else primitive(model, geom)
            )
            uv = mesh.visual.uv if isinstance(mesh.visual, TextureVisuals) else None
            if uv is not None and material_id >= 0:
                if atlas is not None:
                    uv = box_atlas_uv(mesh.vertex_normals, uv, atlas)
                else:
                    uv = texture_uv(model, material_id, uv, model.geom_size[geom])
            mesh.visual = TextureVisuals(uv=uv, material=materials[material_key])
            geometry_cache[key] = f"geometry_{len(geometry_cache)}"
            output.geometry[geometry_cache[key]] = mesh
        rotation = np.zeros(9)
        mujoco.mju_quat2Mat(rotation, model.geom_quat[geom])
        output.graph.update(
            frame_to=f"geom_{geom}",
            frame_from=f"body_{body}",
            matrix=transform(model.geom_pos[geom], rotation),
            geometry=geometry_cache[key],
            metadata={"mujoco_geom": geom},
        )
    if model.nskin:
        native_scene = mujoco.MjvScene(model, maxgeom=1)
        mujoco.mjv_updateSkin(model, data, native_scene)
        for skin in range(model.nskin):
            body = int(model.skin_bonebodyid[model.skin_boneadr[skin]])
            if body in hidden_bodies or data.xpos[body, 2] < -0.2:
                continue
            start, count = int(model.skin_vertadr[skin]), int(model.skin_vertnum[skin])
            face_start, face_count = (
                int(model.skin_faceadr[skin]),
                int(model.skin_facenum[skin]),
            )
            mesh = trimesh.Trimesh(
                vertices=native_scene.skinvert.reshape(-1, 3)[start : start + count],
                faces=model.skin_face[face_start : face_start + face_count],
                process=False,
            )
            texture_start = int(model.skin_texcoordadr[skin])
            mesh.visual = TextureVisuals(
                uv=texture_uv(
                    model,
                    int(model.skin_matid[skin]),
                    model.skin_texcoord[texture_start : texture_start + count],
                ),
                material=material(
                    model, int(model.skin_matid[skin]), model.skin_rgba[skin]
                ),
            )
            output.add_geometry(
                mesh, node_name=f"skin_{skin}", parent_node_name="mujoco"
            )
    if scene.render_flex:
        for i, dim in enumerate(model.flex_dim):
            if dim == 2:
                indices, start, count = (
                    model.flex_elem,
                    model.flex_elemdataadr[i],
                    model.flex_elemnum[i],
                )
            else:
                indices, start, count = (
                    model.flex_shell,
                    model.flex_shelldataadr[i],
                    model.flex_shellnum[i],
                )
            v = model.flex_vertadr[i]
            mesh = trimesh.Trimesh(
                vertices=data.flexvert_xpos[v : v + model.flex_vertnum[i]],
                faces=indices[start : start + 3 * count].reshape(-1, 3),
                process=False,
            )
            surface = material(model, int(model.flex_matid[i]), model.flex_rgba[i])
            surface.doubleSided = True
            mesh.visual = TextureVisuals(material=surface)
            output.add_geometry(
                mesh, node_name=f"skin_{model.nskin + i}", parent_node_name="mujoco"
            )
    path = RESULTS / name / "scene.glb"
    path.parent.mkdir(parents=True, exist_ok=True)
    output.export(path, file_type="glb")
    return {
        "file": path.name,
        "bytes": path.stat().st_size,
        "geometries": len(output.geometry),
        "bounds": output.bounds.tolist(),
    }


PHYSICS = PUBLIC / "physics"
RESULTS = ROOT / "tmp" / "export"
COMPILE = mujoco.MjSpec.compile
SPECS = {}


def capture_spec(spec, *args, **kwargs):
    model = COMPILE(spec, *args, **kwargs)
    SPECS[id(model)] = spec.copy()
    return model


def compact(model, path, ray_meshes=(), excluded_bodies=()):
    spec = SPECS[id(model)].copy()
    for key in dir(model.opt):
        if not key.startswith("_"):
            setattr(spec.option, key, getattr(model.opt, key))
    for geom in spec.geoms:
        if (
            geom.type == mujoco.mjtGeom.mjGEOM_MESH
            and not (geom.contype or geom.conaffinity)
            and geom.meshname not in ray_meshes
        ):
            geom.type = mujoco.mjtGeom.mjGEOM_SPHERE
            geom.meshname = ""
            geom.size = (0.001, 0, 0)
        geom.material = ""
    for skin in spec.skins:
        skin.material = ""
    for flex in spec.flexes:
        flex.material = ""
    for material in tuple(spec.materials):
        spec.delete(material)
    for texture in tuple(spec.textures):
        spec.delete(texture)
    used = {
        geom.meshname for geom in spec.geoms if geom.type == mujoco.mjtGeom.mjGEOM_MESH
    }
    for mesh in tuple(spec.meshes):
        if mesh.name in ray_meshes:
            continue
        if mesh.name not in used:
            spec.delete(mesh)
            continue
        index = model.mesh(mesh.name).id
        graph = model.mesh_graph[int(model.mesh_graphadr[index]) :]
        count = int(graph[0])
        vertices = model.mesh_vert[
            int(model.mesh_vertadr[index]) + graph[2 + count : 2 + 2 * count]
        ]
        rotation = np.zeros(9)
        mujoco.mju_quat2Mat(rotation, model.mesh_quat[index])
        name = mesh.name
        spec.delete(mesh)
        spec.add_mesh(
            name=name,
            uservert=(
                vertices @ rotation.reshape(3, 3).T + model.mesh_pos[index]
            ).ravel(),
            maxhullvert=count,
        )
    for body in spec.bodies:
        if body.name:
            index = model.body(body.name).id
            if body.frame is not None:
                body.set_frame(body.parent.add_frame())
            body.pos = model.body_pos[index]
            body.quat = model.body_quat[index]
            if model.body_mass[index] > 0:
                body.fullinertia = (np.nan, 0, 0, 0, 0, 0)
                body.mass = model.body_mass[index]
                body.inertia = model.body_inertia[index]
                body.ipos = model.body_ipos[index]
                body.iquat = model.body_iquat[index]
    for joint in spec.joints:
        if joint.name and joint.type in (
            mujoco.mjtJoint.mjJNT_HINGE,
            mujoco.mjtJoint.mjJNT_SLIDE,
        ):
            joint.armature = model.dof_armature[model.joint(joint.name).dofadr[0]]
    for site in spec.sites:
        if site.name:
            index = model.site(site.name).id
            site.pos = model.site_pos[index]
            site.quat = model.site_quat[index]
    compiled = COMPILE(spec)
    for key in (
        "geom_contype",
        "geom_conaffinity",
        "geom_priority",
        "actuator_gainprm",
        "actuator_biasprm",
        "actuator_forcelimited",
        "actuator_forcerange",
        "body_gravcomp",
        "hfield_data",
    ):
        getattr(compiled, key)[:] = getattr(model, key)
    if compiled.nbody != model.nbody or compiled.ngeom != model.ngeom:
        raise ValueError("Compact physics model changed body or geometry indices")
    if len(excluded_bodies):
        compiled = exclude_bodies(model, compiled, spec, excluded_bodies)
    mujoco.mj_saveModel(compiled, str(path))
    return compiled, spec


def exclude_bodies(model, compiled, spec, excluded_bodies):
    """Render-only bodies must form a suffix so retained physics indices stay valid."""
    for body in excluded_bodies:
        spec.delete(spec.body(model.body(int(body)).name))
    reduced = COMPILE(spec)
    for kind, before, after in (
        ("body", model.nbody, reduced.nbody),
        ("geom", model.ngeom, reduced.ngeom),
        ("joint", model.njnt, reduced.njnt),
        ("actuator", model.nu, reduced.nu),
        ("equality", model.neq, reduced.neq),
    ):
        if before < after or any(
            getattr(model, kind)(i).name != getattr(reduced, kind)(i).name
            for i in range(after)
        ):
            raise ValueError(f"Removing bodies changed retained {kind} indices")
    if not np.array_equal(
        model.jnt_qposadr[: reduced.njnt], reduced.jnt_qposadr
    ) or not np.array_equal(model.jnt_dofadr[: reduced.njnt], reduced.jnt_dofadr):
        raise ValueError("Removing bodies changed retained joint addresses")
    for key in ("geom_contype", "geom_conaffinity", "geom_priority", "body_gravcomp"):
        getattr(reduced, key)[:] = getattr(compiled, key)[: len(getattr(reduced, key))]
    return reduced


def trim_metadata(meta, reduced, data):
    meta["render_initial"] = np.column_stack((data.xpos, data.xquat)).ravel()
    meta["render_bodies"] = np.arange(reduced.nbody)
    meta["initial"]["qpos"] = meta["initial"]["qpos"][: reduced.nq]
    meta["initial"]["qvel"] = meta["initial"]["qvel"][: reduced.nv]
    meta["collision_meta"]["robot"] = meta["collision_meta"]["robot"][: reduced.ngeom]
    for key, value in meta["collision_masks"].items():
        count = len(getattr(reduced, key))
        meta["collision_masks"][key] = value[:count]


def clean(value):
    if isinstance(value, np.ndarray):
        return clean(value.tolist())
    if isinstance(value, np.generic):
        return clean(value.item())
    if isinstance(value, (list, tuple)):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        return {str(key): clean(item) for key, item in value.items()}
    if isinstance(value, float) and not np.isfinite(value):
        return "Infinity" if value > 0 else "-Infinity"
    return value


def save(name, value, *, target=RESULTS):
    (target / f"{name}.json").write_text(
        json.dumps(clean(value), ensure_ascii=False, separators=(",", ":")) + "\n"
    )


def skin_metadata(model):
    result = []
    for skin in range(model.nskin):
        start, count = int(model.skin_vertadr[skin]), int(model.skin_vertnum[skin])
        bones = []
        first, total = int(model.skin_boneadr[skin]), int(model.skin_bonenum[skin])
        for bone in range(first, first + total):
            address, length = (
                int(model.skin_bonevertadr[bone]),
                int(model.skin_bonevertnum[bone]),
            )
            bones.append(
                {
                    "body": int(model.skin_bonebodyid[bone]),
                    "position": model.skin_bonebindpos[bone],
                    "quaternion": model.skin_bonebindquat[bone],
                    "vertices": model.skin_bonevertid[address : address + length],
                    "weights": model.skin_bonevertweight[address : address + length],
                }
            )
        result.append(
            {"vertices": model.skin_vert[start : start + count], "bones": bones}
        )
    return result


def align_wrist_home(scene, offset, *, grippers):
    model, data = scene.model, scene.data
    for side in ("left", "right"):
        joints = np.array(
            [
                index
                for index in range(model.njnt)
                if model.joint(index).name.startswith(f"{side}_")
                and model.jnt_type[index] == mujoco.mjtJoint.mjJNT_HINGE
            ]
        )
        q = model.jnt_qposadr[joints]
        body = model.body(f"{side}_wrist_pitch_link").id
        position = data.xpos[body] + offset
        rotation = data.xmat[body].reshape(3, 3).copy()
        if grippers:
            gripper = model.body(f"{side}/dm_{side}_gripper_base").id
            mount = np.zeros(9)
            mujoco.mju_quat2Mat(mount, model.body_quat[gripper])
            rotation = rotation @ mount.reshape(3, 3).T
        initial = data.qpos[q].copy()

        def residual(angles, q, body, position, rotation, initial):
            data.qpos[q] = angles
            mujoco.mj_kinematics(model, data)
            return np.concatenate(
                (
                    10 * (data.xpos[body] - position),
                    Rotation.from_matrix(
                        data.xmat[body].reshape(3, 3) @ rotation.T
                    ).as_rotvec(),
                    0.001 * (angles - initial),
                    [0.01 * (angles[5] - initial[5])],
                )
            )

        arguments = (q, body, position, rotation, initial)
        candidates = []
        for roll in (-2.5, 2.5) if grippers else (initial[4],):
            seed = initial.copy()
            seed[4] = roll
            result = least_squares(
                residual,
                seed,
                args=arguments,
                bounds=tuple(model.jnt_range[joints].T),
                max_nfev=1000,
                ftol=1e-12,
                xtol=1e-12,
                gtol=1e-12,
            )
            candidates.append((np.linalg.norm(result.fun[:6]), result.x))
        angles = min(candidates, key=lambda item: item[0])[1]
        error = residual(angles, *arguments)
        if np.linalg.norm(error[:3]) > 0.02 or np.linalg.norm(error[3:6]) > 0.005:
            raise RuntimeError(f"{side} 腕部初始姿态无法在关节限位内对齐")
        scene.home[q] = angles
    RobotScene.reset(scene)


def collision_metadata(collision, model, speed):
    robot = np.zeros(model.nbody, dtype=bool)
    root = model.body("base_link").id
    robot[root] = True
    for body in range(root + 1, model.nbody):
        robot[body] = robot[model.body_parentid[body]]
    return {
        **{
            name: getattr(collision, name)
            for name in (
                "driven_q",
                "driven_v",
                "lower",
                "upper",
                "followers",
            )
        },
        "clearance": collision.clearance,
        "approach_gain": collision.approach_gain,
        "robot": robot[model.geom_bodyid],
        "speed": speed,
    }


def wrist_offsets(scene):
    model = scene.model
    if scene.grippers:
        for side, label in enumerate(("left", "right")):
            gripper = model.body(f"{label}/dm_{label}_gripper_base").id
            for offsets in scene.wrist_offsets.values():
                offsets[side, :3, 3] = -offsets[side, :3, :3] @ model.body_pos[gripper]
    return scene.wrist_offsets


def export_runtime(scene, asset):
    name = asset
    model, data, collision = scene.model, scene.data, scene.collision
    mujoco.mj_forward(model, data)
    controlled = [
        int(np.flatnonzero(model.jnt_qposadr == address)[0])
        for address in scene.controlled_q
    ]
    meta = {
        "name": name,
        "grippers": scene.grippers,
        "dt": model.opt.timestep,
        "initial": {
            key: getattr(data, key).copy()
            for key in ("qpos", "qvel", "mocap_pos", "mocap_quat")
        },
        "controlled_q": scene.controlled_q,
        "robotName": semi_lv1.NAME,
        "gains": [sim_gains(model.joint(i).name) for i in controlled],
        "joint_targets": [
            semi_lv1.JOINT_TARGET[model.joint(i).name] for i in controlled
        ],
        "driven_q": scene.driven_q,
        "driven_v": scene.driven_v,
        "motion_eq": scene.motion_eq,
        "servo_a": scene.servo_a,
        "hand_a": scene.hand_a,
        "hand_q": scene.hand_q,
        "hand_limits": [hand.limits for hand in scene.hands],
        "hand_commands": [hand.command.copy() for hand in scene.hands],
        "ik_body_pos": scene.ik.model.body_pos,
        "targets": scene.ik_targets,
        "wrists": scene.wrists,
        "objects": scene.objects,
        "object_q": scene.object_q,
        "object_v": scene.object_v,
        "head_position": scene.head_position,
        "wrist_offsets": wrist_offsets(scene),
        "skin": skin_metadata(model),
        "collision_meta": collision_metadata(collision, model, scene.joint_speed),
        "collision_masks": {
            key: getattr(collision.model, key)
            for key in (
                "geom_contype",
                "geom_conaffinity",
                "geom_margin",
                "geom_gap",
                "flex_contype",
                "flex_conaffinity",
                "pair_margin",
            )
        },
    }
    if scene.render_flex and model.nflex:
        meta["flex"] = model.flex_vertnum
    if scene.servo_velocity_feedforward != 1:
        meta["servo_velocity_feedforward"] = scene.servo_velocity_feedforward
    meta.update(scene.export_metadata())
    path = RESULTS / asset / "physics.mjb"
    for key, resource in scene.export_resources().items():
        save(key, resource, target=path.parent)
    compiled, _ = compact(
        model, path, getattr(scene, "ray_meshes", ()), scene.excluded_bodies
    )
    if compiled.nbody != model.nbody:
        trim_metadata(meta, compiled, data)
    meta["layout"] = bindings(compiled)["layout"]
    save("physics", meta, target=path.parent)
    result = export_scene(scene, asset)
    if scene.camera:
        result["camera"] = scene.camera
    return result


def export_keyik():
    scene = RobotScene(grippers=True, environment=mujoco.MjSpec(), object_names=[])
    try:
        ik = scene.ik
        network = ik.keyik()
        weights = PHYSICS / network.path.name
        copyfile(network.path, weights)
        mujoco.mj_saveModel(ik.model, str(PHYSICS / "keyik.mjb"))
        scales = iter(ik.gmr.weights[::3])
        frames = [
            (body, next(scales) if jacp is not None else 0, next(scales))
            for _, _, _, jacp, _, body in ik.gmr.rotations
        ]
        save(
            "keyik",
            {
                "frames": frames,
                "roll": ik.gmr.shoulders,
                "shoulders": [joint for joint, _ in ik.workspace.limits],
                "reach": [radius for _, radius in ik.workspace.limits],
                "weights": f"physics/{weights.name}",
                "weights_sha256": sha256(weights.read_bytes()).hexdigest(),
                "mujoco": mujoco.__version__,
                "xml": model_source(semi_lv1.SCENE_XML),
                **{
                    key: getattr(ik, key)
                    for key in (
                        "base",
                        "yaw_joint",
                        "yaw_q",
                        "wrists",
                        "lower",
                        "upper",
                        "joints",
                        "dofs",
                        "task_weights",
                    )
                },
            },
            target=PHYSICS,
        )
    finally:
        scene.close()


def model_source(path):
    root = Path(__file__).resolve().parents[2]
    return str(path.relative_to(root if path.is_relative_to(root) else ROBOT_ROOT))


@cache
def robot_reference(grippers):
    """A bare workcell, independent of every scene and its hooks."""
    scene = RobotScene(grippers=grippers, environment=mujoco.MjSpec(), object_names=[])
    try:
        return scene.model
    finally:
        scene.close()


def validate_workcell(model, grippers, *, lift=False):
    """Allow placements, contacts and props, but keep the SDK's kinematic chain."""
    reference = robot_reference(grippers)

    def check(name, actual, expected, fields):
        for key in fields.split():
            if not np.allclose(getattr(actual, key), getattr(expected, key), atol=1e-8):
                raise ValueError(f"Robot definition changed: {name}.{key}")

    def mounted(item, original):
        if model.body(item.bodyid[0]).name != reference.body(original.bodyid[0]).name:
            raise ValueError(f"Robot mount changed: {original.name}")

    names = [
        reference.body(i).name
        for i in range(1, reference.nbody)
        if reference.body_mocapid[i] < 0
    ]
    if lift:
        names.remove("base_link")
    articulated = (
        mujoco.MjModel.from_xml_path(str(semi_lv1.MODEL_XML)) if lift else None
    )
    validate_robot(reference, model, names, articulated=articulated)
    for i in range(reference.nu):
        motor = reference.actuator(i)
        actual = model.actuator(motor.name)
        if model.joint(actual.trnid[0]).name != reference.joint(motor.trnid[0]).name:
            raise ValueError(f"Tool transmission changed: {motor.name}")
        check(motor.name, actual, motor, "ctrlrange gear gainprm biasprm")
    for side in ("left", "right"):
        name = f"{side}_tcp"
        site, original = model.site(name), reference.site(name)
        mounted(site, original)
        check(name, site, original, "pos quat")
    for i in range(reference.ncam):
        camera = reference.cam(i)
        actual = model.cam(camera.name)
        mounted(actual, camera)
        check(camera.name, actual, camera, "mode pos quat fovy")
        if not np.array_equal(
            model.cam_resolution[actual.id], reference.cam_resolution[i]
        ):
            raise ValueError(f"Robot camera resolution changed: {camera.name}")
        suffix = camera.name.split("/")[-1]
        if (
            sum(model.cam(j).name.split("/")[-1] == suffix for j in range(model.ncam))
            != 1
        ):
            raise ValueError(f"Ambiguous robot camera: {suffix}")


def build_scene(name):
    owner, _, subdir = (REFERENCE_MODEL if name == HAND_MODEL else name).partition("/")
    module = ".".join(
        filter(None, ("playground_lite.src.scenes", owner, "build", subdir, "scene"))
    )
    scene = import_module(module).create_scene(grippers=name != HAND_MODEL)
    try:
        offset = getattr(scene, "wrist_home_offset", None)
        if scene.grippers:
            hand = getattr(scene, "hand_home_offset", offset)
            offset = getattr(scene, "gripper_home_offset", offset or (0, 0, 0))
            if hand != offset and (hand is not None or any(offset)):
                # Solve the other wrist placement against the same arm kinematics.
                initial = scene.home.copy()
                if hand is not None:
                    align_wrist_home(scene, hand, grippers=False)
                scene.poses = {
                    "hand": {
                        "home": scene.home[scene.controlled_q].copy(),
                        "targets": scene.ik_targets.copy(),
                    }
                }
                scene.home[:] = initial
                RobotScene.reset(scene)
            align_wrist_home(scene, offset, grippers=True)
        if hasattr(scene, "prepare_export"):
            scene.prepare_export()
        validate_workcell(scene.model, scene.grippers)
        return scene
    except Exception:
        scene.close()
        raise


def workspace_models():
    models = {}
    for path in sorted(SCENES.glob("*/playground.json")):
        config = json.loads(path.read_text())
        if config.get("mode") != "workcell":
            continue
        models.setdefault(config["model"], set()).update(config.get("resources", []))
    return models


def main():
    PHYSICS.mkdir(parents=True, exist_ok=True)
    RESULTS.mkdir(parents=True, exist_ok=True)
    models = {REFERENCE_MODEL: set(), HAND_MODEL: set(), **workspace_models()}
    parser = argparse.ArgumentParser()
    parser.add_argument("scene", nargs="?", choices=models)
    parser.add_argument(
        "--weights", action="store_true", help="同步已完成训练的 ONNX 及配套 IK 资源"
    )
    parser.add_argument(
        "--publish", action="store_true", help="只打包并更新指定场景的部署资源"
    )
    args = parser.parse_args()
    if args.publish and args.scene is None:
        parser.error("--publish 需要指定场景")
    if args.weights:
        export_keyik()
    if args.scene is None:
        if args.weights:
            return
        manifest = {}
        for name in models:
            subprocess.run(
                [
                    sys.executable,
                    str(Path(__file__).resolve().parents[1] / "native.py"),
                    "resources.models.export",
                    name,
                ],
                check=True,
            )
            manifest[name] = json.loads((RESULTS / name / "scene.json").read_text())
        pack_scenes(RESULTS, manifest)
        for name, resources in models.items():
            publish_physics(name, resources)
        return
    name = args.scene
    (RESULTS / name).mkdir(parents=True, exist_ok=True)
    mujoco.MjSpec.compile = capture_spec
    scene = build_scene(name)
    try:
        result = (
            export_scene(scene, name)
            if name == HAND_MODEL
            else export_runtime(scene, name)
        )
    finally:
        scene.close()
        mujoco.MjSpec.compile = COMPILE
    (RESULTS / name / "scene.json").write_text(json.dumps(result))
    if args.publish:
        pack_scenes(RESULTS, {name: result}, split_meshes=True)
        publish_physics(name, models[name])
        share_robot_visuals(only=name)
    print(name, result, flush=True)


def publish_physics(name, resources):
    if name == HAND_MODEL:
        return
    source, target = RESULTS / name, runtime(name)
    for file in ("physics.mjb", "physics.json", *resources):
        copyfile(source / file, target / file)


if __name__ == "__main__":
    main()
