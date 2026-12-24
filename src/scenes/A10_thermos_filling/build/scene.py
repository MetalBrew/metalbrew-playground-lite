from typing import ClassVar

import mujoco
import numpy as np
from scipy.spatial.transform import Rotation

from playground_lite.src.scenes.shared.build.cable import cable
from playground_lite.src.scenes.shared.build.robot.scene import (
    RobotScene,
)
from playground_lite.src.scenes.shared.build.worktable import (
    TABLE_TOP,
    TABLE_X,
    TABLE_Y,
    add_worktable,
)

from ...shared.build.references import bindings, contact, ref
from .models import (
    CONTACT,
    STOPPER_RIM,
    STOPPER_TOP_SCALE,
    assets,
    ball,
    box,
    cylinder,
    hollow,
    imported,
    ring,
)

DESK = TABLE_TOP
WALL = 0.608
MOUTH = 0.2178
NECK = 0.0168
THREADS = {
    "stopper": (0.206, np.deg2rad(110), 0.008, 0.019),
    "cup": (0.2025, np.deg2rad(90), 0.011, 0.018),
}
VALVE_TRAVEL = np.deg2rad(75)
SWITCH_TRAVEL = np.deg2rad(9)
FUNNEL = ((0.0095, 0), (0.0095, 0.031), (0.043, 0.067))
OUTLET_Z = -0.037
HEATER = (-0.159, -0.087)
FLOOR = 0.0
CABLE_CONTACT = 1024
POT = (0.424, -0.014, DESK + 0.0004)
SIDEWAYS = Rotation.from_euler("y", -90, degrees=True).as_quat(scalar_first=True)


def free(spec, name, pos, quat=(1, 0, 0, 0)):
    body = spec.worldbody.add_body(name=name, pos=pos, quat=quat)
    body.add_freejoint(name=name)
    return body


def bottle(spec, parts):
    foot = spec.worldbody.add_body(name="bottle_foot", pos=(POT[0], POT[1], DESK))
    ring(
        spec,
        foot,
        "bottle_trivet",
        ((0.030, 0.001), (0.043, 0.001), (0.043, 0.006), (0.030, 0.006)),
        "recess",
    )
    flask = foot.add_body(name="flask", pos=(0, 0, POT[2] - DESK))
    imported(flask, parts, "flask")
    cylinder(flask, (0, 0, 0.005), 0.033, 0.010)
    hollow(
        spec,
        flask,
        "vessel",
        ((0.0305, 0.010), (0.0305, 0.183), (NECK, 0.213), (NECK, MOUTH)),
        0.0035,
        10,
    )
    cup = free(spec, "cup", np.asarray(POT) + (0, 0, THREADS["cup"][0]))
    imported(cup, parts, "cup")
    cup.mass, cup.inertia, cup.explicitinertial = (
        0.049,
        (0.000018, 0.000018, 0.000023),
        True,
    )
    cup.ipos = (0, 0, 0.020)
    hollow(
        spec,
        cup,
        "cup_wall",
        ((0.0271, 0.0), (0.0243, 0.012), (0.0214, 0.028), (0.0195, 0.035)),
        0.0012,
        12,
    )
    cylinder(cup, (0, 0, 0.0375), 0.0194, 0.007, friction=(1.35, 0.012, 0.001))

    stopper = free(spec, "stopper", np.asarray(POT) + (0, 0, THREADS["stopper"][0]))
    imported(stopper, parts, "stopper")
    cylinder(stopper, (0, 0, 0.007), 0.0158, 0.014, mass=0.021)
    rim_height = 0.0052 * STOPPER_TOP_SCALE
    cylinder(
        stopper,
        (0, 0, STOPPER_RIM + rim_height / 2),
        0.0184,
        rim_height,
        mass=0.015,
        friction=(1.40, 0.012, 0.001),
    )
    for lid in (stopper, cup):
        thread_joint(spec, flask, lid, *THREADS[lid.name][:3])


def thread_joint(spec, flask, lid, seat, turn, rise):
    name = "thread" if lid.name == "stopper" else "outer_thread"
    thread = flask.add_body(
        name=f"{name}_guide",
        pos=(0, 0, seat),
        mass=0.013,
        inertia=(4e-6, 4e-6, 4e-6),
        explicitinertial=True,
    )
    thread.add_joint(
        name=f"{name}_turn",
        type=mujoco.mjtJoint.mjJNT_HINGE,
        axis=(0, 0, 1),
        damping=0.0055,
        frictionloss=0.006,
        armature=0.00005,
        range=(0, turn),
        limited=True,
        solref_limit=(-85000, -400),
        solimp_limit=(0.999, 0.9999, 0.0001, 0.5, 2),
    )
    thread.add_joint(
        name=f"{name}_rise",
        type=mujoco.mjtJoint.mjJNT_SLIDE,
        axis=(0, 0, 1),
        damping=0.5,
        armature=0.0003,
    )
    spec.add_equality(
        name=f"{name}_pitch",
        type=mujoco.mjtEq.mjEQ_JOINT,
        objtype=mujoco.mjtObj.mjOBJ_JOINT,
        name1=f"{name}_rise",
        name2=f"{name}_turn",
        data=(0, rise / turn, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
        solref=(-220000, -1100),
        solimp=(0.999, 0.9999, 0.0001, 0.5, 2),
    )
    spec.add_equality(
        name=f"{name}_engagement",
        type=mujoco.mjtEq.mjEQ_WELD,
        objtype=mujoco.mjtObj.mjOBJ_BODY,
        name1=thread.name,
        name2=lid.name,
        data=(0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0.8, 0),
        solref=(-220000, -1000),
        solimp=(0.999, 0.9999, 0.0001, 0.5, 2),
    )


def funnel(spec):
    xy = (0.326, -0.168)
    cradle = spec.worldbody.add_body(name="funnel_cradle", pos=(*xy, DESK))
    cylinder(cradle, (0, 0, 0.0035), 0.029, 0.007, "recess")
    ring(
        spec,
        cradle,
        "cradle_ring",
        ((0.014, 0.006), (0.025, 0.006), (0.022, 0.022), (0.014, 0.022)),
        "recess",
    )
    hollow(spec, cradle, "cradle_socket", ((0.0134, 0.006), (0.0134, 0.022)), 0.008, 8)
    cylinder(cradle, (0, 0, 0.0035), 0.028, 0.007)
    body = free(
        spec,
        "funnel",
        (*xy, DESK + 0.0076),
        Rotation.from_euler("z", -105, degrees=True).as_quat(scalar_first=True),
    )
    profile = (
        (0.0109, 0),
        (0.0113, 0.001),
        (0.0115, 0.030),
        (0.0436, 0.064),
        (0.0453, 0.0655),
        (0.0455, 0.067),
        (0.0444, 0.0685),
        (0.043, 0.067),
        (0.0095, 0.031),
        (0.0095, 0.0005),
    )
    ring(spec, body, "funnel_shell", profile, "pp")
    ring(
        spec,
        body,
        "funnel_rim",
        ((0.044, 0.065), (0.0457, 0.066), (0.0457, 0.0677), (0.044, 0.0685)),
        "pp_grip",
    )
    ring(
        spec,
        body,
        "funnel_seat",
        ((0.0114, 0.030), (0.020, 0.035), (0.019, 0.037), (0.013, 0.032)),
        "pp_grip",
    )
    body.mass, body.inertia, body.explicitinertial = (
        0.037,
        (0.000027, 0.000027, 0.000031),
        True,
    )
    body.ipos = (0, 0, 0.046)
    hollow(spec, body, "funnel_wall", FUNNEL, 0.0019, 10)
    for angle in np.linspace(0, 2 * np.pi, 6, endpoint=False):
        cosine, sine = np.cos(angle), np.sin(angle)
        box(
            body,
            (0.016 * cosine, 0.016 * sine, 0.0345),
            (0.009, 0.005, 0.0046),
            quat=Rotation.from_euler("z", angle).as_quat(scalar_first=True),
        )
    box(body, (0.046, 0, 0.053), (0.030, 0.018, 0.008), "pp_grip")
    box(body, (0.046, 0, 0.053), (0.030, 0.018, 0.008))
    for x in (0.052, 0.055, 0.058):
        box(body, (x, 0, 0.0572), (0.001, 0.012, 0.0007), "pp")


def plate(spec, wall, y, key, lamp):
    origin = (WALL - 0.014, y, 0.975)
    box(wall, origin, (0.012, 0.093, 0.094), "plate")
    box(wall, (origin[0] - 0.0064, y, 0.975), (0.002, 0.081, 0.082), "recess")
    box(wall, (origin[0] - 0.0077, y, 0.975), (0.002, 0.077, 0.078), "plate")
    x = origin[0] - 0.0091
    front = Rotation.from_euler("y", 90, degrees=True).as_quat(scalar_first=True)
    cylinder(wall, (x, y, 1.002), 0.0091, 0.003, "ink", quat=front)
    cylinder(
        wall, (x - 0.002, y, 1.002), 0.0073, 0.003, lamp, quat=front, name=f"{key}_lamp"
    )
    for dy in (-0.036, 0.036):
        cylinder(wall, (x, y + dy, 0.992), 0.002, 0.0016, "metal_top", quat=front)
    return x


def panel(spec, parts):
    wall = spec.worldbody.add_body(name="panel")
    box(wall, (WALL + 0.001, 0.139, 0.899), (0.025, 0.467, 0.319), "wall")
    box(wall, (WALL + 0.001, 0.139, 0.899), (0.025, 0.467, 0.319))
    for z in (0.746, 1.053):
        box(wall, (WALL - 0.012, 0.139, z), (0.003, 0.459, 0.003), "teal")
    tap = spec.worldbody.add_body(
        name="tap", pos=(WALL - 0.068, 0.174, 0.889), quat=(0, 0, 0, 1)
    )
    imported(tap, parts, "flange", "spout")
    box(tap, (-0.018, -0.002, 0.048), (0.087, 0.037, 0.038))
    cylinder(tap, (0.043, -0.002, 0.031), 0.0135, 0.025)
    valve = tap.add_body(name="valve", pos=(0.005, -0.001, 0.078))
    imported(valve, parts, "lever", "badge")
    valve.add_joint(
        name="valve",
        type=mujoco.mjtJoint.mjJNT_HINGE,
        axis=(0, 0, -1),
        limited=True,
        range=(0, VALVE_TRAVEL),
        damping=0.028,
        armature=0.0002,
        frictionloss=0.038,
    )
    cylinder(
        valve, (0, 0, 0.014), 0.0215, 0.044, mass=0.091, friction=(1.12, 0.008, 0.0005)
    )
    for i in range(20):
        a = i * 2 * np.pi / 20
        box(
            valve,
            (0.022 * np.cos(a), 0.022 * np.sin(a), 0.014),
            (0.003, 0.003, 0.028),
            "metal_top",
            quat=Rotation.from_euler("z", a).as_quat(scalar_first=True),
        )
    x_flow = plate(spec, wall, 0.060, "flow", "flow_led")
    for start, end in (
        ((-0.010, 0.967), (-0.002, 0.978)),
        ((-0.002, 0.978), (0.005, 0.967)),
        ((0.005, 0.967), (0.005, 0.960)),
        ((0.005, 0.960), (-0.002, 0.956)),
        ((-0.002, 0.956), (-0.010, 0.960)),
        ((-0.010, 0.960), (-0.010, 0.967)),
    ):
        wall.add_geom(
            type=mujoco.mjtGeom.mjGEOM_CAPSULE,
            fromto=(
                x_flow - 0.001,
                0.060 + start[0],
                start[1],
                x_flow - 0.001,
                0.060 + end[0],
                end[1],
            ),
            size=(0.0012,),
            material="ink",
            contype=0,
            conaffinity=0,
            mass=0,
        )
    x = plate(spec, wall, 0.297, "heat", "heat_led")
    switch = wall.add_body(name="switch", pos=(x - 0.003, 0.297, 0.961))
    spring = 0.17 * 3 * np.sqrt(3) / (2 * SWITCH_TRAVEL)
    switch.add_joint(
        name="switch",
        type=mujoco.mjtJoint.mjJNT_HINGE,
        axis=(0, 1, 0),
        limited=True,
        range=(-1.10 * SWITCH_TRAVEL, 1.10 * SWITCH_TRAVEL),
        stiffness=(-spring, 0, spring / SWITCH_TRAVEL**2),
        damping=0.016,
        armature=0.0002,
        solref_limit=(0.004, 1),
    )
    box(switch, (0, 0, 0), (0.011, 0.060, 0.049), "pp_grip")
    box(switch, (0, 0, 0), (0.011, 0.060, 0.049), mass=0.065)
    box(switch, (-0.006, 0, 0.013), (0.001, 0.002, 0.007), "plate")
    for dy, dz, sy, sz in (
        (0, -0.018, 0.008, 0.0013),
        (0, -0.010, 0.008, 0.0013),
        (-0.0035, -0.014, 0.0013, 0.007),
        (0.0035, -0.014, 0.0013, 0.007),
    ):
        box(switch, (-0.006, dy, dz), (0.001, sy, sz), "plate")
    return wall, tap


def tools(spec, wall, tap):
    nozzle = free(spec, "nozzle", (0.431, 0.115, DESK + 0.016), SIDEWAYS)
    ring(
        spec,
        nozzle,
        "nozzle_shell",
        (
            (0.006, OUTLET_Z),
            (0.0087, OUTLET_Z),
            (0.0103, -0.031),
            (0.0103, -0.022),
            (0.0148, -0.018),
            (0.015, -0.011),
            (0.0123, -0.008),
            (0.0123, 0.015),
            (0.0109, 0.018),
            (0.006, 0.018),
        ),
        "teal",
    )
    ring(
        spec,
        nozzle,
        "nozzle_bezel",
        (
            (0.006, -0.039),
            (0.0094, -0.039),
            (0.0104, -0.035),
            (0.0104, -0.028),
            (0.0099, -0.027),
            (0.006, -0.028),
        ),
        "metal_top",
    )
    cylinder(nozzle, (0, 0, -0.014), 0.0149, 0.015, mass=0.035)
    cylinder(
        nozzle, (0, 0, 0.001), 0.0126, 0.037, mass=0.047, friction=(1.1, 0.008, 0.0005)
    )
    cylinder(nozzle, (0, 0, -0.031), 0.0104, 0.018)
    for z in (-0.003, 0.002, 0.007, 0.012):
        ring(
            spec,
            nozzle,
            f"nozzle_grip_{z}",
            ((0.0122, z), (0.014, z + 0.001), (0.014, z + 0.003), (0.0122, z + 0.004)),
            "rubber",
        )

    heater = free(spec, "heater", (0.358, 0.253, DESK + 0.022), SIDEWAYS)
    ring(
        spec,
        heater,
        "probe_stainless",
        (
            (0.0002, -0.166),
            (0.0045, -0.165),
            (0.0054, -0.160),
            (0.0054, -0.017),
            (0.008, -0.013),
            (0.008, -0.009),
            (0.0002, -0.009),
        ),
        "metal_top",
    )
    for z in (-0.154, -0.145, -0.136, -0.127, -0.118, -0.109, -0.100, -0.091):
        ring(
            spec,
            heater,
            f"probe_band_{z}",
            ((0.0053, z), (0.0062, z), (0.0062, z + 0.002), (0.0053, z + 0.002)),
            "copper",
            points=32,
        )
    ring(
        spec,
        heater,
        "probe_handle",
        (
            (0.006, -0.012),
            (0.0114, -0.012),
            (0.014, -0.008),
            (0.014, 0.025),
            (0.012, 0.029),
            (0.0078, 0.030),
            (0.006, 0.037),
            (0.0042, 0.038),
            (0.0042, 0.030),
            (0.006, 0.021),
        ),
        "rubber",
    )
    ring(
        spec,
        heater,
        "probe_collar",
        (
            (0.013, -0.009),
            (0.020, -0.009),
            (0.0217, -0.007),
            (0.0217, -0.002),
            (0.020, 0),
            (0.013, 0.002),
        ),
        "teal",
    )
    cylinder(heater, (0, 0, -0.005), 0.0209, 0.007, mass=0.004)
    cylinder(heater, (0, 0, -0.089), 0.0061, 0.153, mass=0.064)
    cylinder(
        heater, (0, 0, 0.01), 0.014, 0.039, mass=0.078, friction=(1.15, 0.008, 0.0005)
    )
    ball(heater, (0.0138, 0, 0.016), 0.003, "heat_led", name="probe_lamp")
    cylinder(wall, (WALL - 0.016, 0.298, 0.874), 0.012, 0.026, "rubber", quat=SIDEWAYS)
    cylinder(
        wall, (WALL - 0.027, 0.298, 0.874), 0.009, 0.012, "metal_top", quat=SIDEWAYS
    )

    hose_segments = (
        (
            (0.497, 0.176, 0.914),
            (0.497, 0.176, 0.805),
            (0.550, 0.166, 0.748),
            (0.550, 0.099, 0.748),
        ),
        (
            (0.550, 0.099, 0.748),
            (0.550, 0.038, 0.748),
            (0.487, 0.063, 0.748),
            (0.406, 0.063, 0.748),
        ),
        (
            (0.406, 0.063, 0.748),
            (0.332, 0.063, 0.748),
            (0.220, 0.037, 0.748),
            (0.220, 0.113, 0.748),
        ),
        (
            (0.220, 0.113, 0.748),
            (0.220, 0.181, 0.748),
            (0.298, 0.151, 0.748),
            (0.341, 0.130, 0.748),
        ),
        (
            (0.341, 0.130, 0.748),
            (0.369, 0.116, 0.748),
            (0.387, 0.115, 0.756),
            (0.414, 0.115, 0.756),
        ),
    )
    wire_segments = (
        (
            (WALL - 0.032, 0.298, 0.874),
            (0.500, 0.298, 0.874),
            (0.553, 0.392, 0.745),
            (0.472, 0.400, 0.745),
        ),
        (
            (0.472, 0.400, 0.745),
            (0.388, 0.408, 0.745),
            (0.326, 0.400, 0.745),
            (0.238, 0.410, 0.745),
        ),
        (
            (0.238, 0.410, 0.745),
            (0.151, 0.420, 0.745),
            (0.150, 0.365, 0.745),
            (0.149, 0.311, 0.745),
        ),
        (
            (0.149, 0.311, 0.745),
            (0.148, 0.257, 0.745),
            (0.166, 0.200, 0.745),
            (0.211, 0.206, 0.745),
        ),
        (
            (0.211, 0.206, 0.745),
            (0.256, 0.212, 0.745),
            (0.269, 0.253, 0.762),
            (0.323, 0.253, 0.762),
        ),
    )
    contact = CONTACT | {
        "contype": CABLE_CONTACT,
        "conaffinity": 256,
        "condim": 3,
        "priority": 1,
        "friction": (0.35, 0.004, 0.0002),
        "solref": (0.012, 1.2),
        "solimp": (0.84, 0.94, 0.003, 0.5, 2),
    }
    return cable(
        spec,
        "hose",
        tap,
        hose_segments,
        0.007,
        contact=contact,
        anchor=nozzle,
        outlet_length=0.015,
        terminal_axis=(0, 0, 1),
        terminal_length=0.014,
        segment_length=0.039,
        bend_radius=0.034,
        bend_travel=0.73,
        color=(0.09, 0.22, 0.25, 1),
        stiffness=0.008,
        damping=0.0016,
        link_mass=0.0034,
    ) + cable(
        spec,
        "heater_cord",
        wall,
        wire_segments,
        0.0032,
        contact=contact,
        anchor=heater,
        outlet_length=0.012,
        terminal_axis=(0, 0, 1),
        terminal_length=0.010,
        segment_length=0.043,
        bend_radius=0.028,
        bend_travel=0.85,
        stiffness=0.004,
        damping=0.0012,
        link_mass=0.0018,
    )


def environment():
    spec = mujoco.MjSpec()
    add_worktable(spec, "light_gray")
    spec.compiler.degree = False
    parts = assets(spec)
    bottle(spec, parts)
    funnel(spec)
    wall, tap = panel(spec, parts)
    joints = [
        "thread_turn",
        "thread_rise",
        "outer_thread_turn",
        "outer_thread_rise",
        "valve",
        "switch",
        *tools(spec, wall, tap),
    ]
    return spec, joints


class ThermosFillingScene(RobotScene):
    camera: ClassVar = {
        "position": [0.04, 1.69, 0.85],
        "target": [0.435, 0.87, -0.075],
    }
    wrist_home_offset = (-0.07, 0, 0.07)
    hand_home_offset = (-0.14, 0, 0.04)

    title = "Thermos filling | simulation"

    def __init__(self, *, grippers=True):
        spec, names = environment()
        super().__init__(
            grippers=grippers,
            position_servos=True,
            environment=spec,
            object_names=("cup", "stopper", "funnel", "nozzle", "heater"),
        )
        self.tune_position_servos()
        self.home[self.model.joint("objects/switch").qposadr[0]] = -SWITCH_TRAVEL
        joints = [self.model.joint(f"objects/{name}") for name in names]
        q_slices, v_slices = [], []
        for joint in joints:
            ball_joint = joint.type[0] == mujoco.mjtJoint.mjJNT_BALL
            q, v = int(joint.qposadr[0]), int(joint.dofadr[0])
            q_slices.append(np.arange(q, q + (4 if ball_joint else 1)))
            v_slices.append(np.arange(v, v + (3 if ball_joint else 1)))
        self.object_q = np.concatenate((self.object_q, *q_slices))
        self.object_v = np.concatenate((self.object_v, *v_slices))
        self.reset()

    def configure_spec(self, spec):
        spec.geom("floor").conaffinity |= CABLE_CONTACT
        spec.option.iterations = 55
        spec.option.ls_iterations = 12

    def thread_metadata(self, name, lid):
        seat, turn, rise, preload = THREADS[lid]
        model = self.model
        return {
            "weld": ref("equality", f"objects/{name}_engagement"),
            "body": ref("body", f"objects/{lid}"),
            "turn": turn,
            "pitch": rise / turn,
            "seat": seat,
            "preload": preload,
            "joints": [
                [ref("qpos", j.name), ref("dof", j.name)]
                for kind in ("turn", "rise")
                for j in (model.joint(f"objects/{name}_{kind}"),)
            ],
        }

    def export_metadata(self):
        return bindings(self.model, thermos=self.filling_metadata())

    def filling_metadata(self):
        model = self.model
        return {
            "bodies": {
                name: ref("body", f"objects/{name}")
                for name in (
                    "flask",
                    "thread_guide",
                    "stopper",
                    "cup",
                    "funnel",
                    "nozzle",
                    "heater",
                )
            },
            "joints": {
                name: [ref("qpos", j.name), ref("dof", j.name)]
                for name in ("thread_turn", "thread_rise", "valve", "switch")
                for j in (model.joint(f"objects/{name}"),)
            },
            "thread": self.thread_metadata("thread", "stopper"),
            "outerThread": self.thread_metadata("outer_thread", "cup"),
            "cableContactImpedance": [
                [contact(model, int(geom)), model.geom_solimp[geom]]
                for geom in np.flatnonzero(model.geom_contype == CABLE_CONTACT)
            ],
            "switchTravel": SWITCH_TRAVEL,
            "valveTravel": VALVE_TRAVEL,
            "lamps": [
                ref("geom", f"objects/{name}_lamp")
                for name in ("flow", "heat", "probe")
            ],
            "outlet": OUTLET_Z,
            "funnel": FUNNEL,
            "flask": {
                "mouth": MOUTH,
                "radius": NECK,
                "base": 0.011,
                "capacity": 580,
                "profile": (
                    (0.0305, 0.011),
                    (0.0305, 0.183),
                    (NECK, 0.213),
                    (NECK, MOUTH),
                ),
            },
            "heater": HEATER,
            "desk": {"z": DESK, "x": TABLE_X, "y": TABLE_Y},
            "floor": FLOOR,
            "shell": (
                (0.035, 0.002),
                (0.035, 0.183),
                (0.028, 0.200),
                (0.025, 0.210),
                (0.0195, MOUTH),
            ),
        }


create_scene = ThermosFillingScene
