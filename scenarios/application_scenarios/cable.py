import mujoco
import numpy as np
from scipy.spatial.transform import Rotation


def bezier(controls):
    a, b, c, d = np.asarray(controls)
    t = np.linspace(0.0, 1.0, 80)[:, None]
    return (
        (1 - t) ** 3 * a + 3 * t * (1 - t) ** 2 * b + 3 * t**2 * (1 - t) * c + t**3 * d
    )


def cable(
    spec,
    name,
    outlet_body,
    segments,
    radius,
    *,
    contact,
    anchor=None,
    outlet_length=None,
    terminal_axis=None,
    terminal_length=None,
    segment_length=0.024,
    bend_radius=0.047,
    bend_travel=0.31,
    stiffness=0.042,
    damping=0.0022,
    link_mass=0.0026,
    color=(0.13, 0.15, 0.16, 1),
):
    curve = np.vstack(
        [bezier(segment)[:-1] for segment in segments] + [[segments[-1][-1]]]
    )
    distance = np.r_[0, np.cumsum(np.linalg.norm(np.diff(curve, axis=0), axis=1))]
    length = distance[-1]
    count = max(1, round(length / segment_length))
    samples = np.linspace(0, length, count + 1)
    if outlet_length is not None or terminal_axis is not None:
        lead = outlet_length if outlet_length is not None else length / count
        tail = (terminal_length or length / count) if terminal_axis is not None else 0
        span = length - lead - tail
        flexible = max(1, round(span / segment_length))
        samples = np.r_[0, np.linspace(lead, length - tail, flexible + 1)]
        if tail:
            samples = np.r_[samples, length]
    positions = np.column_stack(
        [np.interp(samples, distance, axis) for axis in curve.T]
    )
    exit_axis = np.subtract(segments[0][1], segments[0][0])
    exit_axis /= np.linalg.norm(exit_axis)
    first_length = (
        outlet_length
        if outlet_length is not None
        else np.linalg.norm(positions[1] - positions[0])
    )
    positions[1] = positions[0] + exit_axis * first_length
    material = spec.add_material(
        name=f"{name}_jacket", rgba=color, roughness=0.8, metallic=0.03
    )
    jacket = contact | {"group": 0, "material": material.name, "mass": link_mass}
    if anchor is None:
        anchor = spec.worldbody.add_body(name=f"{name}_anchor", pos=positions[-1])
        anchor.add_geom(
            type=mujoco.mjtGeom.mjGEOM_BOX,
            pos=(0, 0, -0.0005),
            size=(0.0095, 0.009, 0.0055),
            **(
                contact
                | {
                    "group": 0,
                    "material": material.name,
                    "friction": (0.6, 0.005, 0.0003),
                }
            ),
        )
    anchor_rotation = Rotation.from_quat(anchor.quat, scalar_first=True).inv()
    anchor_point = anchor_rotation.apply(positions[-1] - anchor.pos)
    if terminal_axis is not None:
        terminal_axis = np.asarray(terminal_axis, dtype=float)
        terminal_axis /= np.linalg.norm(terminal_axis)
        terminal_end = anchor_point + tail * terminal_axis
        anchor.add_geom(
            type=mujoco.mjtGeom.mjGEOM_CAPSULE,
            fromto=(*anchor_point, *terminal_end),
            size=(radius, 0, 0),
            **jacket,
        )
        positions = positions[:-1]
        positions[-1] = anchor.pos + anchor_rotation.inv().apply(terminal_end)
        anchor_point = terminal_end
    parent = outlet_body
    previous_rotation = Rotation.from_quat(outlet_body.quat, scalar_first=True)
    position = previous_rotation.inv().apply(positions[0] - outlet_body.pos)
    joints = []
    last_length = 0
    for index, delta in enumerate(np.diff(positions, axis=0)):
        last_length = np.linalg.norm(delta)
        x = delta / last_length
        up = (0, 1, 0) if abs(x[2]) > 0.99 else (0, 0, 1)
        y = np.cross(up, x)
        y /= np.linalg.norm(y)
        rotation = Rotation.from_matrix(np.column_stack((x, y, np.cross(x, y))))
        link = parent.add_body(
            name=f"{name}_{index}",
            pos=position,
            quat=(previous_rotation.inv() * rotation).as_quat(scalar_first=True),
        )
        if index:
            neutral_turn = np.arccos(
                np.clip(previous_rotation.as_matrix()[:, 0] @ x, -1, 1)
            )
            max_turn = 2 * np.arcsin(min(1, last_length / (2 * bend_radius)))
            joint = link.add_joint(
                name=link.name,
                type=mujoco.mjtJoint.mjJNT_BALL,
                limited=True,
                range=(0, max(0, min(bend_travel, max_turn - neutral_turn))),
                stiffness=stiffness,
                damping=damping,
                armature=0.000025,
                solref_limit=(0.004, 1),
                solimp_limit=(0.99, 0.999, 0.001, 0.5, 2),
            )
            joints.append(joint.name)
        if index == 1:
            spec.add_exclude(bodyname1=parent.name, bodyname2=link.name)
        link.add_geom(
            type=mujoco.mjtGeom.mjGEOM_CAPSULE,
            fromto=(0, 0, 0, last_length, 0, 0),
            size=(radius, 0, 0),
            **jacket,
        )
        parent, previous_rotation, position = link, rotation, (last_length, 0, 0)
    spec.add_equality(
        name=f"{name}_end",
        type=mujoco.mjtEq.mjEQ_CONNECT,
        objtype=mujoco.mjtObj.mjOBJ_BODY,
        name1=parent.name,
        name2=anchor.name,
        data=(last_length, 0, 0, *anchor_point, 0, 0, 0, 0, 0, 0),
        solref=(0.004, 1),
        solimp=(0.99, 0.999, 0.001, 0.5, 2),
    )
    spec.add_exclude(bodyname1=parent.name, bodyname2=anchor.name)
    return joints
