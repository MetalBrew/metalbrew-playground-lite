import json
from pathlib import Path

import mujoco
import numpy as np
from scipy.spatial.transform import Rotation

from playground_lite.scenarios.application_scenarios.basic_operation.environment import (
    OBJECTS,
    tabletop_spec,
)
from playground_lite.scenarios.application_scenarios.basic_operation.scene import (
    BasicOperationScene,
)

ASSETS = Path(__file__).with_name("assets")
DESK = 0.740
STRIP_POSE = (0.490, 0.015, DESK)
BAYS = (-0.060, -0.010, 0.040, 0.090)
FACE = 0.030
PIN_WIDTH = 0.00630
PIN_THICKNESS = 0.00155
SLOT_WIDTH = 0.00740
SLOT_THICKNESS = 0.00210
SHUTTER_TRAVEL = 0.00315
SOCKET_CONTACT = (-900000.0, -1400.0)
ROCKER_ANGLE = np.deg2rad(8.0)
ROCKER_TORQUE = 0.090
BEND_RADIUS = 0.047
ROCKER_PIVOT = (-0.100, 0, 0.02955)
TWO = ((-0.00635, 0.0, 0, 0.016), (0.00635, 0.0, 0, 0.016))
THREE = (
    (-0.0079 * np.cos(np.pi / 6), -0.00395, 30, 0.018),
    (0.0079 * np.cos(np.pi / 6), -0.00395, -30, 0.018),
    (0.0, 0.0103, 0, 0.021),
)
ROWS = ((0.0058, TWO), (-0.0045, THREE))
PLUGS = (
    (
        "compact_a",
        "compact",
        0,
        (0.313, 0.141),
        (0, 0, -90),
        (0.032, 0.034, 0.034),
        0.064,
    ),
    (
        "charger",
        "charger",
        0,
        (0.427, -0.108),
        (-90, 0, 24),
        (0.037, 0.038, 0.039),
        0.094,
    ),
    (
        "compact_b",
        "compact",
        0,
        (0.426, -0.193),
        (0, -90, -24),
        (0.032, 0.034, 0.034),
        0.064,
    ),
    (
        "grounded",
        "grounded",
        1,
        (0.370, 0.022),
        (0, 90, 0),
        (0.0375, 0.039, 0.020),
        0.049,
    ),
)
CONTACT = {
    "group": 3,
    "contype": 256,
    "conaffinity": 511,
    "condim": 4,
    "friction": (0.7, 0.006, 0.0003),
    "solref": (0.006, 1),
    "mass": 0,
}


def quat(rotation):
    return rotation.as_quat(scalar_first=True)


def box(body, center, size, **options):
    return body.add_geom(
        type=mujoco.mjtGeom.mjGEOM_BOX,
        pos=center,
        size=np.asarray(size) / 2,
        **(CONTACT | options),
    )


def add_visuals(spec, group, body, materials):
    for part in materials[group]:
        body.add_geom(
            name=f"{body.name}/{part['role']}/{part['name']}",
            type=mujoco.mjtGeom.mjGEOM_MESH,
            meshname=part["name"],
            material=part["name"],
            contype=0,
            conaffinity=0,
            mass=0,
        )


def polygon_area(polygon):
    return (
        abs(
            np.dot(polygon[:, 0], np.roll(polygon[:, 1], -1))
            - np.dot(polygon[:, 1], np.roll(polygon[:, 0], -1))
        )
        / 2
    )


def split_polygon(polygon, normal, offset):
    inside, outside = [], []
    distances = polygon @ normal - offset
    for p, q, d, e in zip(
        polygon, np.roll(polygon, -1, axis=0), distances, np.roll(distances, -1)
    ):
        if d <= 1e-10:
            inside.append(p)
        if d >= -1e-10:
            outside.append(p)
        if d * e < -1e-20:
            intersection = p + (q - p) * (d / (d - e))
            inside.append(intersection)
            outside.append(intersection)
    return np.asarray(inside), np.asarray(outside)


def cut_slot(polygon, center, axes):
    bounds = [
        (normal * sign, normal @ center * sign + width)
        for normal, width in zip(axes, (SLOT_THICKNESS / 2, SLOT_WIDTH / 2))
        for sign in (-1, 1)
    ]
    inside, pieces = polygon, []
    for normal, offset in bounds:
        inside, outside = split_polygon(inside, normal, offset)
        if len(inside) < 3 or polygon_area(inside) < 1e-10:
            return [polygon]
        if len(outside) >= 3 and polygon_area(outside) >= 1e-10:
            pieces.append(outside)
    return pieces


def pin_colliders(spec):
    result = {}
    for length in sorted({pin[3] for _, pins in ROWS for pin in pins}):
        name = f"pin_{round(length * 1000)}"
        full = (PIN_THICKNESS / 2, PIN_WIDTH / 2)
        vertices = [
            (sign_x * width, sign_y * depth, z)
            for z, (width, depth) in (
                (0, full),
                (-(length - 0.0014), full),
                (-(length - 0.0003), (0.0004, 0.00125)),
            )
            for sign_x in (-1, 1)
            for sign_y in (-1, 1)
        ]
        spec.add_mesh(name=name, uservert=np.asarray(vertices).ravel())
        result[length] = name
    return result


def socket_colliders(spec):
    panels = [
        np.array(
            ((-0.0249, -0.027), (0.0249, -0.027), (0.0249, 0.027), (-0.0249, 0.027))
        )
    ]
    for row, pins in ROWS:
        for x, y, angle, _ in pins:
            axes = Rotation.from_euler("z", angle, degrees=True).as_matrix()[:2, :2].T
            panels = [
                piece
                for panel in panels
                for piece in cut_slot(panel, np.array((x, y + row)), axes)
            ]
    names = []
    for index, panel in enumerate(panels):
        name = f"socket_wall_{index}"
        vertices = [(x, y, z) for z in (0.007, FACE) for x, y in panel]
        spec.add_mesh(name=name, uservert=np.asarray(vertices).ravel())
        names.append(name)
    return names


def bezier(controls):
    a, b, c, d = np.asarray(controls)
    t = np.linspace(0.0, 1.0, 80)[:, None]
    return (
        (1 - t) ** 3 * a + 3 * t * (1 - t) ** 2 * b + 3 * t**2 * (1 - t) * c + t**3 * d
    )


def cable(spec, name, outlet_body, segments, radius):
    curve = np.vstack(
        [bezier(segment)[:-1] for segment in segments] + [[segments[-1][-1]]]
    )
    distance = np.r_[0, np.cumsum(np.linalg.norm(np.diff(curve, axis=0), axis=1))]
    length = distance[-1]
    positions = np.column_stack(
        [
            np.interp(np.linspace(0, length, round(length / 0.024) + 1), distance, axis)
            for axis in curve.T
        ]
    )
    exit_axis = np.subtract(segments[0][1], segments[0][0])
    exit_axis /= np.linalg.norm(exit_axis)
    first_length = np.linalg.norm(positions[1] - positions[0])
    positions[1] = positions[0] + exit_axis * first_length
    material = spec.add_material(
        name=f"{name}_jacket", rgba=(0.13, 0.15, 0.16, 1), roughness=0.8, metallic=0.03
    )
    jacket = CONTACT | {"group": 0, "material": material.name, "mass": 0.0026}
    anchor = spec.worldbody.add_body(name=f"{name}_anchor", pos=positions[-1])
    box(
        anchor,
        (0, 0, -0.0005),
        (0.019, 0.018, 0.011),
        group=0,
        material=material.name,
        friction=(0.6, 0.005, 0.0003),
    )
    parent = outlet_body
    previous_rotation = Rotation.from_quat(outlet_body.quat, scalar_first=True)
    position = previous_rotation.inv().apply(positions[0] - outlet_body.pos)
    joints = []
    last_length = 0
    for index, delta in enumerate(np.diff(positions, axis=0)):
        last_length = np.linalg.norm(delta)
        x = delta / last_length
        y = np.cross((0, 0, 1), x)
        y /= np.linalg.norm(y)
        rotation = Rotation.from_matrix(np.column_stack((x, y, np.cross(x, y))))
        link = parent.add_body(
            name=f"{name}_{index}",
            pos=position,
            quat=quat(previous_rotation.inv() * rotation),
        )
        if index:
            neutral_turn = np.arccos(
                np.clip(previous_rotation.as_matrix()[:, 0] @ x, -1, 1)
            )
            max_turn = 2 * np.arcsin(last_length / (2 * BEND_RADIUS))
            joint = link.add_joint(
                name=link.name,
                type=mujoco.mjtJoint.mjJNT_BALL,
                limited=True,
                range=(0, min(0.31, max_turn - neutral_turn)),
                stiffness=0.042,
                damping=0.0022,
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
        data=(last_length, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
        solref=(0.004, 1),
        solimp=(0.99, 0.999, 0.001, 0.5, 2),
    )
    spec.add_exclude(bodyname1=parent.name, bodyname2=anchor.name)
    return joints


def environment():
    spec = tabletop_spec()
    for name, *_ in OBJECTS:
        spec.delete(spec.body(name))
    spec.compiler.degree = False
    materials = json.loads((ASSETS / "parts.json").read_text())
    with np.load(ASSETS / "cad-meshes.npz") as meshes:
        for parts in materials.values():
            for part in parts:
                name = part["name"]
                metal = part["material"] == "metal"
                spec.add_mesh(
                    name=name,
                    uservert=meshes[f"{name}_vertices"].ravel(),
                    userface=meshes[f"{name}_faces"].ravel(),
                    inertia=mujoco.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
                )
                spec.add_material(
                    name=name,
                    rgba=part["color"],
                    metallic=0.88 if metal else 0.03,
                    roughness=0.27 if metal else 0.57,
                )
    orientation = Rotation.from_euler("z", -90, degrees=True)
    strip = spec.worldbody.add_body(
        name="strip", pos=STRIP_POSE, quat=quat(orientation)
    )
    strip.add_freejoint(name="strip")
    add_visuals(spec, "strip", strip, materials)
    box(strip, (0, 0, 0.0042), (0.233, 0.053, 0.007), mass=0.57)
    box(strip, (-0.1065, 0, 0.017), (0.023, 0.054, 0.018))
    box(strip, (-0.087, 0, 0.018), (0.004, 0.054, 0.022))
    for x in (-0.1, 0.1):
        for y in (-0.016, 0.016):
            box(
                strip,
                (x, y, 0.0014),
                (0.009, 0.0065, 0.0028),
                friction=(1.35, 0.020, 0.001),
            )
    rocker = strip.add_body(name="rocker", pos=ROCKER_PIVOT)
    spring = ROCKER_TORQUE * 3 * np.sqrt(3) / (2 * ROCKER_ANGLE)
    rocker.add_joint(
        name="rocker",
        type=mujoco.mjtJoint.mjJNT_HINGE,
        axis=(1, 0, 0),
        limited=True,
        range=(-1.10 * ROCKER_ANGLE, 1.10 * ROCKER_ANGLE),
        armature=0.000016,
        damping=0.006,
        stiffness=(-spring, 0, spring / ROCKER_ANGLE**2),
        solref_limit=(0.004, 1),
        solimp_limit=(0.99, 0.999, 0.001, 0.5, 2),
    )
    add_visuals(spec, "rocker", rocker, materials)
    for sign in (-1, 1):
        box(
            rocker,
            (0, sign * 0.006, 0.0011),
            (0.0149, 0.012, 0.0049),
            quat=quat(Rotation.from_rotvec((sign * 0.105, 0, 0))),
            mass=0.005,
        )
    socket_meshes = socket_colliders(spec)
    sub_joints = ["rocker"]
    for index, x in enumerate(BAYS):
        outlet = strip.add_body(name=f"outlet_{index}", pos=(x, 0, 0))
        add_visuals(spec, "outlet", outlet, materials)
        for mesh in socket_meshes:
            outlet.add_geom(
                type=mujoco.mjtGeom.mjGEOM_MESH,
                meshname=mesh,
                **(
                    CONTACT
                    | {
                        "friction": (0.06, 0.002, 0.0001),
                        "solref": SOCKET_CONTACT,
                        "priority": 1,
                    }
                ),
            )
        for group in ("two_shutter", "three_shutter"):
            shutter = outlet.add_body(
                name=f"{group}_{index}",
                mass=0.002,
                inertia=(0.0000001, 0.0000001, 0.0000001),
                explicitinertial=True,
            )
            shutter.add_joint(
                name=shutter.name,
                type=mujoco.mjtJoint.mjJNT_SLIDE,
                axis=(1, 0, 0),
                damping=0.6,
                stiffness=150,
                armature=0.001,
            )
            add_visuals(spec, group, shutter, materials)
            sub_joints.append(shutter.name)
    pin_meshes = pin_colliders(spec)
    plug_bodies = {}
    for name, group, row, xy, angles, size, mass in PLUGS:
        rotation = Rotation.from_euler("xyz", angles, degrees=True)
        level = np.abs(rotation.as_matrix()[2, :2]) @ (np.array(size[:2]) / 2)
        vertical = rotation.as_matrix()[2, 2]
        pin_length = max(length for _, _, _, length in ROWS[row][1])
        level += max(-vertical * size[2], vertical * (pin_length - 0.0003))
        body = spec.worldbody.add_body(
            name=name, pos=(*xy, DESK + level + 0.0006), quat=quat(rotation)
        )
        body.add_freejoint(name=name)
        add_visuals(spec, group, body, materials)
        y = -0.0005 if row else 0
        box(body, (0, y, size[2] / 2), size, mass=mass, friction=(1.15, 0.010, 0.0005))
        for x, y, angle, pin_length in ROWS[row][1]:
            body.add_geom(
                type=mujoco.mjtGeom.mjGEOM_MESH,
                meshname=pin_meshes[pin_length],
                pos=(x, y, 0),
                quat=quat(Rotation.from_euler("z", angle, degrees=True)),
                **(CONTACT | {"mass": 0.0012}),
            )
        plug_bodies[name] = body
    ground = plug_bodies["grounded"]
    ground_end = np.asarray(ground.pos) + Rotation.from_quat(
        ground.quat, scalar_first=True
    ).apply((0, -0.029, 0.0102))
    strip_end = np.asarray(STRIP_POSE) + orientation.apply((-0.127, 0, 0.013))
    base = DESK + 0.0042
    sub_joints += cable(
        spec,
        "strip_cord",
        strip,
        (
            (
                strip_end,
                (strip_end[0], 0.231, strip_end[2]),
                (0.497, 0.320, base),
                (0.564, 0.347, base),
            ),
            (
                (0.564, 0.347, base),
                (0.600, 0.361, base),
                (0.629, 0.351, base),
                (0.670, 0.351, base),
            ),
        ),
        0.0042,
    )
    sub_joints += cable(
        spec,
        "plug_cord",
        ground,
        (
            (
                ground_end,
                (ground_end[0], -0.105, ground_end[2]),
                (0.338, -0.189, base),
                (0.350, -0.262, base),
            ),
            (
                (0.350, -0.262, base),
                (0.364, -0.347, base),
                (0.427, -0.368, base),
                (0.502, -0.364, base),
            ),
            (
                (0.502, -0.364, base),
                (0.574, -0.360, base),
                (0.622, -0.342, base),
                (0.670, -0.342, base),
            ),
        ),
        0.00365,
    )
    return spec, sub_joints


class PlugInsertionScene(BasicOperationScene):
    title = "Plug insertion | simulation"

    def __init__(self):
        spec, names = environment()
        super().__init__(
            grippers=True,
            position_servos=True,
            environment=spec,
            object_names=["strip", *(name for name, *_ in PLUGS)],
        )
        self.tune_position_servos()
        body_joint = self.model.joint("objects/rocker")
        self.home[body_joint.qposadr[0]] = ROCKER_ANGLE
        joints = [self.model.joint(f"objects/{name}") for name in names]
        q_slices, v_slices = [], []
        for joint in joints:
            ball = joint.type[0] == mujoco.mjtJoint.mjJNT_BALL
            q, v = int(joint.qposadr[0]), int(joint.dofadr[0])
            q_slices.append(np.arange(q, q + (4 if ball else 1)))
            v_slices.append(np.arange(v, v + (3 if ball else 1)))
        self.object_q = np.concatenate((self.object_q, *q_slices))
        self.object_v = np.concatenate((self.object_v, *v_slices))
        self.reset()

    def insertion_metadata(self):
        model = self.model
        joint = model.joint("objects/rocker")
        lamp = next(
            geom
            for geom in range(model.ngeom)
            if model.geom(geom).name.startswith("objects/strip/lamp/")
        )
        return {
            "strip": model.body("objects/strip").id,
            "lamp": lamp,
            "face": FACE,
            "rocker": int(joint.qposadr[0]),
            "switchTravel": ROCKER_ANGLE,
            "outlets": [
                {
                    "x": x,
                    "shutters": [
                        int(model.joint(f"objects/{group}_{index}").dofadr[0])
                        for group in ("two_shutter", "three_shutter")
                    ],
                }
                for index, x in enumerate(BAYS)
            ],
            "rows": [{"y": y, "pins": pins} for y, pins in ROWS],
            "travel": SHUTTER_TRAVEL,
            "plugs": [
                {"body": model.body(f"objects/{name}").id, "row": row}
                for name, _, row, *_ in PLUGS
            ],
        }
