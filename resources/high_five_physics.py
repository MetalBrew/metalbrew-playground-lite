import xml.etree.ElementTree as ET

import mujoco
import numpy as np
from scipy.spatial import ConvexHull


def vector(values):
    return " ".join(format(float(v), ".12g") for v in values)


def make_model(source, hand_angles, half_spacing):
    xml = ET.Element("mujoco", model="Semi-LV1 high fives")
    ET.SubElement(
        xml, "compiler", angle="radian", fusestatic="false", inertiafromgeom="false"
    )
    ET.SubElement(
        xml,
        "option",
        timestep="0.002",
        integrator="implicitfast",
        iterations="30",
        tolerance="1e-8",
        cone="elliptic",
    )
    assets = ET.SubElement(xml, "asset")
    world = ET.SubElement(xml, "worldbody")
    actuators = ET.SubElement(xml, "actuator")
    hull_directions = np.mgrid[-2:3, -2:3, -2:3].reshape(3, -1)
    hull_directions = hull_directions[:, np.any(hull_directions, axis=0)]
    meshes = {}
    geom_info = {}
    joints = []
    for robot, x, rotation in [
        ("A", -half_spacing, "1 0 0 0"),
        ("B", half_spacing, "0 0 0 1"),
    ]:
        bodies = [
            ET.SubElement(
                world,
                "body",
                name=f"{robot}_world",
                pos=vector([x, 0, 0]),
                quat=rotation,
            )
        ]
        for body in range(1, source.nbody):
            original = source.body(body).name
            name = f"{robot}_{original.replace('/', '_')}"
            parent = bodies[source.body_parentid[body]]
            item = ET.SubElement(
                parent,
                "body",
                name=name,
                pos=vector(source.body_pos[body]),
                quat=vector(source.body_quat[body]),
                gravcomp="1",
            )
            bodies.append(item)
            mass = source.body_mass[body]
            if mass > 0:
                ET.SubElement(
                    item,
                    "inertial",
                    pos=vector(source.body_ipos[body]),
                    quat=vector(source.body_iquat[body]),
                    mass=str(mass),
                    diaginertia=vector(source.body_inertia[body]),
                )
            side = original.split("_")[0].split("/")[0]
            lane = (
                -1
                if side not in ("left", "right")
                else int((side == "right") == (robot == "A"))
            )
            if source.body_jntnum[body] and side in ("left", "right"):
                joint = source.body_jntadr[body]
                source_name = source.joint(joint).name
                dof = source.jnt_dofadr[joint]
                target = f"{robot}_{source_name.replace('/', '_')}"
                spring = 0
                damping = source.dof_damping[dof]
                rest = 0
                if "/" in source_name:
                    suffix = source_name.split("/", 1)[1][2:]
                    spring = 0.18 if "mcp" in suffix or "cmc" in suffix else 0.10
                    damping = 0.023 if "mcp" in suffix or "cmc" in suffix else 0.014
                    rest = hand_angles.get(suffix, 0)
                else:
                    segment = source_name.removeprefix(f"{side}_").removesuffix(
                        "_joint"
                    )
                    kp, kd = ARM_GAINS[segment]
                    ET.SubElement(
                        actuators,
                        "position",
                        name=target,
                        joint=target,
                        kp=str(kp),
                        kv=str(kd),
                        forcerange="-45 45",
                    )
                ET.SubElement(
                    item,
                    "joint",
                    name=target,
                    type="hinge",
                    axis=vector(source.jnt_axis[joint]),
                    pos=vector(source.jnt_pos[joint]),
                    range=vector(source.jnt_range[joint]),
                    armature=str(source.dof_armature[dof]),
                    damping=str(damping),
                    stiffness=str(spring),
                    springref=str(rest),
                )
                joints.append(
                    (
                        name,
                        target,
                        source_name,
                        robot,
                        side,
                        rest,
                        np.roll(source.body_quat[body], -1).tolist(),
                        source.jnt_axis[joint].tolist(),
                    )
                )
            for geom in range(
                source.body_geomadr[body],
                source.body_geomadr[body] + source.body_geomnum[body],
            ):
                mesh = source.geom_dataid[geom]
                if (
                    mesh < 0
                    or not source.geom_contype[geom]
                    or source.mesh(mesh).name.endswith("_wrist_camera_bracket")
                ):
                    continue
                if mesh not in meshes:
                    start, count = source.mesh_vertadr[mesh], source.mesh_vertnum[mesh]
                    vertices = source.mesh_vert[start : start + count]
                    if "/" not in original:
                        support = np.argmax(vertices @ hull_directions, axis=0)
                        vertices = vertices[np.unique(support)]
                    vertices = vertices[ConvexHull(vertices).vertices]
                    meshes[mesh] = f"collision_{mesh}"
                    ET.SubElement(
                        assets,
                        "mesh",
                        name=meshes[mesh],
                        vertex=vector(vertices.ravel()),
                    )
                gname = f"{robot}_{geom}"
                is_hand = "/" in original
                part = "body"
                if is_hand and "mount" not in original:
                    part = (
                        "palm"
                        if (
                            "palm" in original
                            or "wrist" in original
                            or "thenar" in original
                            or "adductor" in original
                        )
                        else "finger"
                    )
                geom_info[gname] = (int(robot == "B"), part, lane)
                ET.SubElement(
                    item,
                    "geom",
                    name=gname,
                    type="mesh",
                    mesh=meshes[mesh],
                    pos=vector(source.geom_pos[geom]),
                    quat=vector(source.geom_quat[geom]),
                    contype="1" if robot == "A" else "2",
                    conaffinity="2" if robot == "A" else "1",
                    friction="0.55 0.002 0.0001",
                    solref="0.006 1",
                    solimp="0.93 0.985 0.0007",
                    condim="3",
                )
    model = mujoco.MjModel.from_xml_string(ET.tostring(xml, encoding="unicode"))
    return model, joints, [geom_info[model.geom(i).name] for i in range(model.ngeom)]


ARM_GAINS = {
    "shoulder_pitch": (135, 12),
    "shoulder_roll": (110, 10),
    "shoulder_yaw": (80, 7),
    "elbow": (100, 8),
    "wrist_roll": (25, 1.8),
    "wrist_yaw": (20, 1.3),
    "wrist_pitch": (22, 1.2),
}


def dynamics_metadata(model, joints, geoms, source, motion, times, half_cycle):
    beat = np.r_[times, half_cycle - times[::-1]]
    all_times = np.r_[beat, beat[1:] + half_cycle]
    controls = np.zeros((len(all_times), model.nu))
    initial = np.zeros(model.nq)
    mapping = []
    for node, target, source_name, robot, side, rest, quaternion, axis in joints:
        qpos = int(model.jnt_qposadr[model.joint(target).id])
        mapping.append({"node": node, "qpos": qpos, "axis": axis, "rest": quaternion})
        initial[qpos] = rest
        if "/" in source_name:
            continue
        indices, angles = motion[side]
        column = list(indices).index(source.joint(source_name).id)
        reach = angles[:, column]
        active = np.r_[reach, reach[::-1]]
        idle = np.full_like(active, reach[0])
        first, second = (
            (active, idle) if (robot == "A") == (side == "left") else (idle, active)
        )
        controls[:, model.actuator(target).id] = np.r_[first, second[1:]]
        initial[qpos] = reach[0]
    return {
        "period": half_cycle * 2,
        "dt": model.opt.timestep,
        "times": all_times.round(8).tolist(),
        "controls": controls.round(8).tolist(),
        "initialQpos": initial.round(8).tolist(),
        "joints": mapping,
        "geomOwner": [g[0] for g in geoms],
        "geomPart": [g[1] for g in geoms],
        "geomLane": [g[2] for g in geoms],
    }
