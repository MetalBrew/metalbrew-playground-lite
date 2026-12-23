from itertools import pairwise
from math import cos, hypot, pi, sin, sqrt

import mujoco
import numpy as np
from scipy.spatial.transform import Rotation

from ...shared.build.mesh_geometry import beveled_mesh
from ...shared.build.worktable import TABLE_TOP

GEOM = mujoco.mjtGeom
VISUAL = {"contype": 0, "conaffinity": 0, "mass": 0}
CONTACT = {
    "group": 3,
    "contype": 256,
    "conaffinity": 511,
    "condim": 4,
    "friction": (0.85, 0.009, 0.0004),
    "solref": (0.006, 1),
    "mass": 0,
}
CLOSURE_CONTACT = {
    "priority": 1,
    "solref": (0.004, 1),
    "solimp": (0.99, 0.999, 0.001, 0.5, 2),
}
FINISHES = {
    "aluminum": ("#a8afb4", 0.59, 0.33, 1),
    "satin": ("#c1c9cc", 0.45, 0.32, 1),
    "bright": ("#bbc9cb", 0.75, 0.25, 1),
    "powder": ("#343b43", 0.22, 0.56, 1),
    "graphite": ("#21292d", 0.14, 0.41, 1),
    "black": ("#171e22", 0.08, 0.49, 1),
    "rubber": ("#262e30", 0.05, 0.81, 1),
    "liner": ("#495259", 0.28, 0.56, 1),
    "glass": ("#364f57", 0.08, 0.22, 0.13),
    "canopy": ("#566c73", 0.04, 0.24, 0.24),
    "steel": ("#9a9e91", 0.72, 0.35, 1),
    "pei": ("#65584a", 0.36, 0.65, 1),
    "copper": ("#c3804b", 0.68, 0.34, 1),
    "mint": ("#26c99a", 0.10, 0.43, 1),
    "paper": ("#d8d9cf", 0.10, 0.75, 1),
    "print": ("#4da99c", 0.05, 0.43, 1),
    "print_edge": ("#65b7a6", 0.05, 0.40, 1),
    "amber": ("#db9a55", 0.08, 0.36, 1),
    "cobalt": ("#4a79ad", 0.08, 0.39, 1),
    "eucalyptus": ("#668d7a", 0.08, 0.40, 1),
    "coral": ("#c96355", 0.08, 0.41, 1),
}

PRINTER = (0.640, -0.062, TABLE_TOP)
SIZE = (0.389, 0.389, 0.445)
BED = (-0.017, 0, 0.144)
BED_SIZE = (0.268, 0.270)
PLATE_SIZE = (0.258, 0.256)
PLATE_THICKNESS = 0.0024
PLATES = ("printed", "blank")
DOOR_ANGLE = 1.67
LID_ANGLE = 1.04
DISPLAY_SIZE = (0.111, 0.065)
AMS_BASE = 0.505
AMS_REAR = 0.151
SPOOL_RADIUS = 0.085
SPOOL_WIDTH = 0.062
FLANGE_WIDTH = 0.016
FLANGE_SECTORS = 10
ROLLER_RADIUS = 0.009
ROLLER_OFFSET = 0.044
ROLLER_HEIGHT = 0.478
SPOOL_HEIGHT = ROLLER_HEIGHT + sqrt(
    (ROLLER_RADIUS + SPOOL_RADIUS) ** 2 - ROLLER_OFFSET**2
)
SLOT_Y = (-0.126, -0.042, 0.042, 0.126)
RACK = (0.365, 0.414, TABLE_TOP)
SPOOLS = (
    ("amber", 0, 0.108),
    ("cobalt", 0.5, 0.415),
    ("eucalyptus", 1, 0.720),
    ("coral", 1, 0.720),
)
CAP_SECTION = (
    (-0.155, 0),
    (-0.155, 0.036),
    (-0.148, 0.076),
    (-0.132, 0.108),
    (-0.109, 0.135),
    (-0.078, 0.155),
    (-0.041, 0.166),
    (0, 0.169),
    (0.044, 0.166),
    (0.084, 0.151),
    (0.116, 0.125),
    (0.138, 0.09),
    (0.149, 0.048),
    (AMS_REAR, 0),
)
Y_AXIS = Rotation.from_euler("x", -pi / 2).as_quat(scalar_first=True)
X_AXIS = Rotation.from_euler("y", pi / 2).as_quat(scalar_first=True)
FRONT = Rotation.from_matrix(((0, 0, -1), (-1, 0, 0), (0, 1, 0)))


def yaw(axis, angle):
    return Rotation.from_euler(axis, angle).as_quat(scalar_first=True)


def rgba(color, alpha):
    return tuple(int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)) + (alpha,)


class Models:
    def __init__(self, spec):
        self.spec = spec
        self.boxes = {}
        for name, (color, metallic, roughness, alpha) in FINISHES.items():
            spec.add_material(
                name=name,
                rgba=rgba(color, alpha),
                metallic=metallic,
                roughness=roughness,
            )

    def proxy(self, body, name, center, size, *, quat=(1, 0, 0, 0), **contact):
        body.add_geom(
            name=f"{name}_contact",
            pos=center,
            quat=quat,
            type=GEOM.mjGEOM_BOX,
            size=np.asarray(size) / 2,
            **(CONTACT | contact),
        )

    def mesh(self, body, mesh, name, center, finish, *, quat=(1, 0, 0, 0)):
        body.add_geom(
            name=name,
            pos=center,
            quat=quat,
            type=GEOM.mjGEOM_MESH,
            meshname=mesh,
            material=finish,
            **VISUAL,
        )

    def box(
        self,
        body,
        name,
        center,
        size,
        finish,
        bevel=0.002,
        *,
        solid=False,
        quat=(1, 0, 0, 0),
        **contact,
    ):
        size = tuple(size)
        key = (size, min(bevel, min(size) * 0.34))
        if key not in self.boxes:
            mesh = f"panel_{len(self.boxes)}"
            self.spec.add_mesh(name=mesh, **beveled_mesh(*key))
            self.boxes[key] = mesh
        self.mesh(body, self.boxes[key], name, center, finish, quat=quat)
        if solid:
            self.proxy(body, name, center, size, quat=quat, **contact)

    def cylinder(
        self,
        body,
        name,
        center,
        radius,
        width,
        finish,
        *,
        quat=(1, 0, 0, 0),
        contact=False,
        **properties,
    ):
        visual = VISUAL | {"material": finish}
        body.add_geom(
            name=name,
            pos=center,
            quat=quat,
            type=GEOM.mjGEOM_CYLINDER,
            size=(radius, width / 2),
            **(CONTACT | properties if contact else visual),
        )

    def segments(self, name, vertices, faces):
        self.spec.add_mesh(
            name=name,
            uservert=np.asarray(vertices).ravel(),
            userface=np.asarray(faces).ravel(),
            inertia=mujoco.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
        )

    def turn(self, name, profile, sides=64, *, sweep=2 * pi):
        closed = sweep == 2 * pi
        angle = np.arange(sides) * (sweep / (sides if closed else sides - 1))
        vertices = [(r * cos(a), r * sin(a), z) for r, z in profile for a in angle]
        faces = []
        for j in range(len(profile)):
            k = (j + 1) % len(profile)
            for i in range(sides if closed else sides - 1):
                h = (i + 1) % sides
                a, b = j * sides + i, j * sides + h
                c, d = k * sides + h, k * sides + i
                faces.extend(((a, b, c), (a, c, d)))
        if not closed:
            for j in range(1, len(profile) - 1):
                a, b, c = 0, j * sides, (j + 1) * sides
                faces.extend(((a, b, c), (a + sides - 1, c + sides - 1, b + sides - 1)))
        self.segments(name, vertices, faces)

    def screw(self, body, name, center, *, quat=(1, 0, 0, 0)):
        self.cylinder(body, name, center, 0.0026, 0.0014, "bright", quat=quat)
        rotation = Rotation.from_quat(quat, scalar_first=True)
        slot = rotation.apply((0, 0, 0.00077)) + center
        self.box(
            body,
            f"{name}_slot",
            slot,
            (0.0025, 0.00049, 0.00027),
            "graphite",
            quat=quat,
        )

    def shell(self, body):
        depth, width, height = SIZE
        front = -depth / 2
        half = width / 2
        self.box(
            body,
            "lower_casting",
            (0, 0, 0.028),
            (depth, width, 0.036),
            "aluminum",
            0.010,
            solid=True,
        )
        self.box(
            body,
            "interior_floor",
            (0.006, 0, 0.048),
            (0.344, 0.344, 0.009),
            "graphite",
            solid=True,
        )
        self.box(
            body,
            "rear_skin",
            (0.188, 0, 0.238),
            (0.013, 0.372, 0.393),
            "powder",
            0.004,
            solid=True,
        )
        self.box(
            body,
            "interior_rear",
            (0.179, 0, 0.229),
            (0.010, 0.341, 0.360),
            "liner",
            solid=True,
        )
        self.box(
            body,
            "front_header",
            (front + 0.008, 0, 0.418),
            (0.017, width, 0.054),
            "aluminum",
            0.005,
            solid=True,
        )
        self.box(
            body,
            "upper_frame",
            (0.003, 0, 0.432),
            (0.362, width, 0.025),
            "graphite",
            0.009,
            solid=True,
        )
        self.box(
            body,
            "top_glass",
            (0.010, 0, height - 0.001),
            (0.337, 0.353, 0.005),
            "glass",
            0.003,
        )
        self.box(
            body, "top_trim", (0.004, 0, 0.449), (0.303, 0.357, 0.010), "black", 0.006
        )
        self.box(
            body,
            "sill",
            (front + 0.007, 0, 0.045),
            (0.014, 0.345, 0.017),
            "graphite",
            solid=True,
        )
        for i, sign in enumerate((-1, 1)):
            y = sign * (half - 0.007)
            self.box(
                body,
                f"side_skin_{i}",
                (0.003, y, 0.238),
                (0.373, 0.015, 0.392),
                "aluminum",
                0.006,
                solid=True,
            )
            self.box(
                body,
                f"side_liner_{i}",
                (0.004, sign * 0.174, 0.225),
                (0.346, 0.009, 0.353),
                "liner",
                solid=True,
            )
            self.box(
                body,
                f"front_pillar_{i}",
                (front + 0.008, sign * 0.181, 0.220),
                (0.017, 0.024, 0.365),
                "aluminum",
                0.005,
                solid=True,
            )
            latch_side = sign == -1
            self.box(
                body,
                f"seal_{i}",
                (front - (0.0033 if latch_side else 0.0005), sign * 0.166, 0.222),
                (0.008 if latch_side else 0.004, 0.010, 0.345),
                "rubber",
                solid=latch_side,
                **CLOSURE_CONTACT,
            )
            self.box(
                body,
                f"seam_{i}",
                (0.151, sign * 0.195, 0.258),
                (0.0016, 0.001, 0.321),
                "liner",
                0.0003,
            )
            self.box(
                body,
                f"led_recess_{i}",
                (-0.145, sign * 0.162, 0.360),
                (0.029, 0.005, 0.051),
                "black",
            )
            self.box(
                body,
                f"led_strip_{i}",
                (-0.145, sign * 0.159, 0.361),
                (0.024, 0.002, 0.039),
                "paper",
                0.0006,
            )
            for j, x in enumerate((-0.156, 0.153)):
                self.cylinder(
                    body,
                    f"foot_{i}_{j}",
                    (x, sign * 0.161, 0.007),
                    0.018,
                    0.014,
                    "rubber",
                )
        for i in range(13):
            self.box(
                body,
                f"rear_louver_{i}",
                (0.1954, -0.123 + i * 0.0085, 0.334),
                (0.0025, 0.0040, 0.034),
                "black",
                0.0008,
            )
        for i, y in enumerate((-0.151, 0.151)):
            self.screw(body, f"rear_screw_{i}", (0.196, y, 0.398), quat=X_AXIS)

        display_rotation = Rotation.from_euler("y", 0.17) * FRONT
        display = body.add_body(
            name="printer_display",
            pos=(front - 0.012, 0.112, 0.439),
            quat=display_rotation.as_quat(scalar_first=True),
        )
        self.box(
            display,
            "display_mount",
            (0, 0, -0.012),
            (0.063, 0.041, 0.025),
            "graphite",
            solid=True,
        )
        self.box(
            display,
            "display_outer",
            (0, 0, 0),
            (0.125, 0.079, 0.019),
            "graphite",
            0.006,
            solid=True,
        )
        self.box(
            display,
            "display_bezel",
            (0, 0, 0.0098),
            (0.117, 0.071, 0.0025),
            "black",
            0.001,
        )
        body.add_body(
            name="printer_brand",
            pos=(front - 0.0017, -0.089, 0.422),
            quat=FRONT.as_quat(scalar_first=True),
        )
        body.add_body(
            name="side_brand",
            pos=(0.018, -0.1963, 0.262),
            quat=Rotation.from_euler("x", pi / 2).as_quat(scalar_first=True),
        )
        self.box(
            body,
            "status_indicator",
            (front - 0.0018, -0.152, 0.402),
            (0.001, 0.016, 0.003),
            "mint",
            0.0004,
        )

    def door(self, printer):
        hinge_x = -0.207
        grip_x, grip_y = -0.057, -0.302
        door = printer.add_body(
            name="glass_door",
            pos=(hinge_x, 0.167, 0.219),
            explicitinertial=1,
            mass=0.52,
            ipos=(-0.004, -0.161, 0),
            inertia=(0.009, 0.005, 0.005),
        )
        door.add_joint(
            name="glass_door",
            type=mujoco.mjtJoint.mjJNT_HINGE,
            axis=(0, 0, -1),
            range=(0, DOOR_ANGLE),
            limited=1,
            damping=0.07,
            frictionloss=0.018,
            armature=0.016,
            solref_limit=(0.012, 1),
        )
        self.box(
            door,
            "door_glass",
            (0, -0.164, 0),
            (0.005, 0.315, 0.330),
            "glass",
            0.0014,
            solid=True,
        )
        for i, z in enumerate((-0.167, 0.167)):
            self.box(
                door,
                f"door_rail_{i}",
                (0, -0.164, z),
                (0.010, 0.331, 0.009),
                "graphite",
                solid=True,
            )
            self.box(
                printer,
                f"fixed_hinge_{i}",
                (hinge_x + 0.006, 0.172, z + 0.219),
                (0.026, 0.016, 0.023),
                "aluminum",
            )
            self.cylinder(door, f"hinge_pin_{i}", (0, 0, z), 0.006, 0.020, "bright")
        for i, y in enumerate((-0.328, 0)):
            self.box(
                door,
                f"door_stile_{i}",
                (0, y, 0),
                (0.009, 0.009, 0.335),
                "graphite",
                solid=True,
            )
        for i, z in enumerate((-0.046, 0.046)):
            self.box(
                door,
                f"door_grip_stem_{i}",
                (grip_x / 2, grip_y, z),
                (-grip_x, 0.017, 0.015),
                "satin",
                solid=True,
            )
        self.box(
            door,
            "door_grip",
            (grip_x, grip_y, 0),
            (0.023, 0.024, 0.111),
            "satin",
            0.004,
            solid=True,
            friction=(2.0, 0.015, 0.0005),
        )
        for i, z in enumerate((-0.046, 0.046)):
            self.screw(
                door,
                f"door_grip_screw_{i}",
                (grip_x - 0.0118, grip_y, z),
                quat=yaw("y", -pi / 2),
            )

    def chamber(self, body):
        x, y, z = BED
        depth, width = BED_SIZE
        self.box(
            body,
            "bed_carriage",
            (x + 0.024, y, z - 0.029),
            (0.239, 0.234, 0.034),
            "graphite",
            0.007,
            solid=True,
        )
        self.box(
            body,
            "bed_thermal_shield",
            (x, y, z - 0.015),
            (0.277, 0.278, 0.021),
            "black",
            0.005,
            solid=True,
        )
        self.box(body, "bed_casting", (x, y, z - 0.007), (0.274, 0.276, 0.011), "steel")
        self.box(
            body,
            "bed_magnet",
            (x, y, z - 0.002),
            (depth, width, 0.004),
            "powder",
            0.0012,
            solid=True,
        )
        for i, sign in enumerate((-1, 1)):
            self.box(
                body,
                f"rear_stop_{i}",
                (x + 0.137, sign * 0.115, z + 0.0065),
                (0.014, 0.026, 0.013),
                "satin",
                0.0019,
                solid=True,
            )
            self.box(
                body,
                f"rear_guide_{i}",
                (x + 0.126, sign * 0.135, z + 0.0035),
                (0.027, 0.010, 0.007),
                "satin",
                0.0013,
                solid=True,
            )
            self.screw(body, f"bed_screw_{i}", (x + 0.140, sign * 0.115, z + 0.0135))
            self.cylinder(
                body,
                f"front_z_rod_{i}",
                (-0.086, sign * 0.153, 0.217),
                0.0048,
                0.331,
                "bright",
            )
            for j, zz in enumerate((0.062, 0.373)):
                self.box(
                    body,
                    f"z_bearing_{i}_{j}",
                    (-0.086, sign * 0.157, zz),
                    (0.021, 0.022, 0.017),
                    "graphite",
                )
            self.box(
                body,
                f"gantry_side_{i}",
                (0.013, sign * 0.153, 0.358),
                (0.310, 0.017, 0.019),
                "black",
            )
            self.box(
                body,
                f"gantry_runner_{i}",
                (-0.018, sign * 0.151, 0.361),
                (0.046, 0.024, 0.031),
                "powder",
            )
            self.cylinder(
                body,
                f"gantry_rod_{i}",
                (-0.018 + sign * 0.013, 0, 0.365),
                0.0048,
                0.308,
                "graphite",
                quat=Y_AXIS,
            )
        self.cylinder(
            body, "rear_lead_screw", (0.159, 0, 0.214), 0.006, 0.315, "bright"
        )
        for i in range(21):
            self.cylinder(
                body,
                f"rear_screw_pitch_{i}",
                (0.159, 0, 0.065 + 0.014 * i),
                0.0064,
                0.0025,
                "liner",
            )
        for i in range(13):
            self.box(
                body,
                f"fan_louver_{i}",
                (0.111, 0.167, 0.189 + 0.0057 * i),
                (0.070, 0.003, 0.0022),
                "black",
            )
        head = body.add_body(name="tool_head", pos=(-0.018, 0.097, 0.342))
        self.box(
            head,
            "tool_carriage",
            (0.015, 0, 0.014),
            (0.045, 0.061, 0.058),
            "graphite",
            0.004,
            solid=True,
        )
        self.box(
            head,
            "tool_face",
            (-0.013, 0, -0.001),
            (0.027, 0.055, 0.056),
            "satin",
            0.006,
            solid=True,
        )
        self.box(
            head,
            "tool_center",
            (-0.028, 0, 0),
            (0.003, 0.032, 0.032),
            "graphite",
            0.001,
        )
        self.cylinder(
            head, "tool_fan", (-0.030, 0, 0.001), 0.0140, 0.002, "black", quat=X_AXIS
        )
        for i in range(5):
            self.box(
                head,
                f"tool_fan_louver_{i}",
                (-0.0317, 0, -0.008 + 0.0044 * i),
                (0.0014, 0.024, 0.001),
                "liner",
            )
        self.box(head, "tool_led", (-0.029, 0, 0.022), (0.0015, 0.018, 0.003), "mint")
        self.box(
            head,
            "heater_block",
            (0, 0, -0.031),
            (0.018, 0.017, 0.011),
            "powder",
            solid=True,
        )
        self.cylinder(head, "nozzle", (0, 0, -0.040), 0.0044, 0.012, "copper")
        self.cylinder(head, "nozzle_tip", (0, 0, -0.047), 0.002, 0.004, "copper")
        for i in range(15):
            yy = -0.141 + 0.016 * i
            xx = 0.011 + 0.058 * (1 - (i / 14) ** 2)
            self.box(
                body,
                f"cable_chain_{i}",
                (xx, yy, 0.398),
                (0.016, 0.015, 0.010),
                "graphite",
                0.0018,
            )

    def ams(self, printer):
        self.box(
            printer,
            "ams_base",
            (0, 0, 0.460),
            (0.334, 0.359, 0.022),
            "powder",
            0.009,
            solid=True,
        )
        self.box(
            printer, "ams_deck", (0, 0, 0.473), (0.305, 0.344, 0.004), "black", 0.004
        )
        for side in (-1, 1):
            self.box(
                printer,
                f"ams_side_{side}",
                (0, side * 0.175, 0.488),
                (0.325, 0.011, 0.026),
                "graphite",
                0.004,
                solid=True,
            )
            self.box(
                printer,
                f"ams_gasket_{side}",
                (-0.006, side * 0.173, 0.5020),
                (0.296, 0.006, 0.0024),
                "rubber",
                0.0006,
                solid=True,
                **CLOSURE_CONTACT,
            )
        self.box(
            printer,
            "ams_apron",
            (-0.163, 0, 0.483),
            (0.013, 0.344, 0.031),
            "graphite",
            0.003,
            solid=True,
        )
        self.box(
            printer,
            "ams_gasket_front",
            (-0.160, 0, 0.50025),
            (0.013, 0.336, 0.004),
            "rubber",
            0.0006,
            solid=True,
            **CLOSURE_CONTACT,
        )
        self.box(
            printer,
            "ams_rear",
            (0.153, 0, 0.488),
            (0.019, 0.342, 0.026),
            "graphite",
            0.004,
            solid=True,
        )
        for i, y in enumerate(SLOT_Y):
            self.rollers(printer, f"ams_{i}", (0, y, ROLLER_HEIGHT))
            self.box(
                printer,
                f"feeder_base_{i}",
                (-0.112, y, 0.498),
                (0.031, 0.031, 0.023),
                "black",
                0.004,
                solid=True,
            )
            self.box(
                printer,
                f"feeder_button_{i}",
                (-0.116, y, 0.510),
                (0.013, 0.016, 0.006),
                "satin",
                0.002,
            )
            self.cylinder(
                printer, f"feeder_tube_{i}", (-0.098, y, 0.507), 0.004, 0.014, "paper"
            )
            self.box(
                printer,
                f"feeder_led_{i}",
                (-0.160, y, 0.500),
                (0.005, 0.014, 0.003),
                "mint",
                0.0008,
            )
            if i < len(SLOT_Y) - 1:
                self.box(
                    printer,
                    f"slot_partition_{i}",
                    (0.006, y + 0.042, 0.501),
                    (0.208, 0.008, 0.033),
                    "powder",
                    solid=True,
                )
        printer.add_body(
            name="ams_brand",
            pos=(-0.170, -0.123, 0.482),
            quat=FRONT.as_quat(scalar_first=True),
        )
        lid = printer.add_body(
            name="ams_lid",
            pos=(AMS_REAR, 0, AMS_BASE),
            explicitinertial=1,
            mass=0.46,
            ipos=(-0.143, 0, 0.087),
            inertia=(0.006, 0.008, 0.009),
        )
        lid.add_joint(
            name="ams_lid",
            type=mujoco.mjtJoint.mjJNT_HINGE,
            axis=(0, 1, 0),
            range=(0, LID_ANGLE),
            limited=1,
            damping=0.16,
            armature=0.016,
            solref_limit=(0.012, 1),
        )
        section = [(x - AMS_REAR, z) for x, z in CAP_SECTION]
        edge = 0.169
        vertices = [(x, y, z) for y in (-edge, edge) for x, z in section]
        count = len(section)
        faces = [(0, i + 1, i) for i in range(1, count - 1)]
        faces += [(count, count + i, count + i + 1) for i in range(1, count - 1)]
        for i in range(count - 1):
            faces.extend(((i, i + 1, count + i + 1), (i, count + i + 1, count + i)))
        self.segments("ams_canopy", vertices, faces)
        self.mesh(lid, "ams_canopy", "ams_canopy", (0, 0, 0), "canopy")
        for i, ((x0, z0), (x1, z1)) in enumerate(pairwise(section)):
            length = hypot(x1 - x0, z1 - z0)
            rotation = yaw("y", -np.arctan2(z1 - z0, x1 - x0))
            center = ((x0 + x1) / 2, 0, (z0 + z1) / 2)
            self.proxy(
                lid,
                f"lid_glass_{i}",
                center,
                (length + 0.002, edge * 2, 0.003),
                quat=rotation,
            )
        curve = np.asarray(section)
        tangent = np.gradient(curve, axis=0)
        normal = np.column_stack((-tangent[:, 1], tangent[:, 0]))
        normal /= np.linalg.norm(normal, axis=1, keepdims=True)
        inner, outer = curve - normal * 0.0032, curve + normal * 0.0032
        trim = [
            (point[0], y, point[1])
            for a, b in zip(inner, outer, strict=True)
            for point, y in ((a, -0.0036), (b, -0.0036), (b, 0.0036), (a, 0.0036))
        ]
        trim_faces = [(0, 2, 1), (0, 3, 2)]
        for i in range(count - 1):
            for j in range(4):
                a, b = i * 4 + j, i * 4 + (j + 1) % 4
                trim_faces.extend(((a, b, b + 4), (a, b + 4, a + 4)))
        a = (count - 1) * 4
        trim_faces.extend(((a, a + 1, a + 2), (a, a + 2, a + 3)))
        self.segments("lid_trim", trim, [(a, c, b) for a, b, c in trim_faces])
        for side in (-1, 1):
            self.mesh(
                lid, "lid_trim", f"lid_trim_{side}", (0, side * edge, 0), "powder"
            )
            self.box(
                lid,
                f"lid_side_flange_{side}",
                (-0.151, side * edge, 0.003),
                (0.305, 0.010, 0.009),
                "graphite",
                solid=True,
            )
            self.proxy(
                lid,
                f"lid_end_{side}",
                (-0.151, side * edge, 0.040),
                (0.267, 0.003, 0.077),
            )
            self.box(
                lid,
                f"lid_hinge_{side}",
                (-0.001, side * 0.137, 0.002),
                (0.025, 0.036, 0.016),
                "graphite",
                0.004,
            )
            self.cylinder(
                printer,
                f"ams_pin_{side}",
                (AMS_REAR, side * 0.137, AMS_BASE),
                0.007,
                0.038,
                "satin",
                quat=Y_AXIS,
            )
        self.box(
            lid,
            "lid_nose",
            (-0.305, 0, 0.003),
            (0.009, 0.340, 0.011),
            "graphite",
            solid=True,
        )
        for side in (-1, 1):
            self.box(
                lid,
                f"lid_handle_stem_{side}",
                (-0.311, side * 0.036, 0.015),
                (0.028, 0.012, 0.013),
                "satin",
                0.003,
                solid=True,
            )
        self.box(
            lid,
            "lid_handle",
            (-0.328, 0, 0.014),
            (0.015, 0.082, 0.014),
            "satin",
            0.004,
            solid=True,
            friction=(2.0, 0.015, 0.0005),
        )

    def rollers(self, body, name, center):
        x, y, z = center
        for i, side in enumerate((-1, 1)):
            xx = x + side * ROLLER_OFFSET
            self.cylinder(
                body,
                f"{name}_roller_{i}",
                (xx, y, z),
                ROLLER_RADIUS,
                0.072,
                "rubber",
                quat=Y_AXIS,
            )
            self.cylinder(
                body,
                f"{name}_roller_{i}_contact",
                (xx, y, z),
                ROLLER_RADIUS,
                0.072,
                None,
                quat=Y_AXIS,
                contact=True,
                friction=(0.74, 0.012, 0.002),
            )
            for j in (-1, 1):
                self.cylinder(
                    body,
                    f"{name}_axle_{i}_{j}",
                    (xx, y + j * 0.038, z),
                    0.0048,
                    0.005,
                    "bright",
                    quat=Y_AXIS,
                )

        for side in (-1, 1):
            self.box(
                body,
                f"{name}_guide_{side}",
                (x, y + side * 0.040, z + 0.007),
                (0.105, 0.006, 0.024),
                "powder",
                0.002,
                solid=True,
            )

    def spools(self):
        rack = self.spec.worldbody.add_body(name="spool_rack", pos=RACK)
        self.box(
            rack,
            "spool_rack_base",
            (0, 0, 0.012),
            (0.221, 0.328, 0.024),
            "graphite",
            0.008,
            solid=True,
        )
        self.box(
            rack,
            "spool_rack_insert",
            (0, 0, 0.026),
            (0.194, 0.307, 0.006),
            "liner",
            0.003,
        )
        for side in (-1, 0, 1):
            self.box(
                rack,
                f"spool_rack_divider_{side}",
                (0, side * 0.147, 0.036),
                (0.162, 0.009, 0.025),
                "satin",
                0.003,
                solid=True,
            )
        for i, y in enumerate((-0.077, 0.077)):
            self.rollers(rack, f"rack_{i}", (0, y, 0.039))
        rack.add_body(
            name="rack_brand",
            pos=(-0.111, 0, 0.013),
            quat=FRONT.as_quat(scalar_first=True),
        )

        edge = FLANGE_WIDTH / 2
        flange = (
            (0.074, -edge),
            (SPOOL_RADIUS - 0.0016, -edge),
            (SPOOL_RADIUS, -edge + 0.0016),
            (SPOOL_RADIUS, edge - 0.0016),
            (SPOOL_RADIUS - 0.0016, edge),
            (0.074, edge),
            (0.073, edge - 0.001),
            (0.073, -edge + 0.001),
        )
        self.turn("flange", flange, 120)
        sector_angle = 2 * pi / FLANGE_SECTORS
        self.turn("flange_sector", flange, 9, sweep=sector_angle)
        axle = Rotation.from_euler("x", -pi / 2)
        sectors = tuple(
            (Rotation.from_euler("y", i * sector_angle) * axle).as_quat(
                scalar_first=True
            )
            for i in range(FLANGE_SECTORS)
        )
        self.turn(
            "spool_hub",
            (
                (0.025, -0.030),
                (0.027, -0.032),
                (0.041, -0.032),
                (0.043, -0.029),
                (0.043, 0.029),
                (0.041, 0.032),
                (0.027, 0.032),
                (0.025, 0.030),
            ),
            72,
        )
        for i, (color, fill, mass) in enumerate(SPOOLS):
            if i < 2:
                origin = (PRINTER[0], PRINTER[1] + SLOT_Y[i], TABLE_TOP + SPOOL_HEIGHT)
            else:
                origin = (
                    RACK[0],
                    RACK[1] + (i - 2.5) * 0.154,
                    RACK[2] + 0.039 + SPOOL_HEIGHT - ROLLER_HEIGHT,
                )
            origin = (origin[0], origin[1], origin[2] + 0.0004)
            inertia = (mass * 0.0021, mass * 0.0037, mass * 0.0021)
            body = self.spec.worldbody.add_body(
                name=f"spool_{color}",
                pos=origin,
                mass=mass,
                ipos=(0, 0, 0),
                inertia=inertia,
                explicitinertial=1,
            )
            body.add_freejoint(name=f"spool_{color}")
            self.mesh(
                body, "spool_hub", f"hub_{color}", (0, 0, 0), "graphite", quat=Y_AXIS
            )
            for side in (-1, 1):
                y = side * (SPOOL_WIDTH - FLANGE_WIDTH) / 2
                self.mesh(
                    body,
                    "flange",
                    f"flange_{color}_{side}",
                    (0, y, 0),
                    "rubber",
                    quat=Y_AXIS,
                )
                for j, quat in enumerate(sectors):
                    body.add_geom(
                        name=f"spool_{color}_{side}_rim_{j}",
                        pos=(0, y, 0),
                        quat=quat,
                        type=GEOM.mjGEOM_MESH,
                        meshname="flange_sector",
                        **(CONTACT | {"friction": (2.8, 0.018, 0.002)}),
                    )
                for spoke in range(6):
                    angle = (spoke + 0.5) * pi / 3
                    radial = (cos(angle), sin(angle))
                    rotation = yaw("y", -angle)
                    self.box(
                        body,
                        f"spoke_{color}_{side}_{spoke}",
                        (0.058 * radial[0], y, 0.058 * radial[1]),
                        (0.035, 0.0048, 0.014),
                        "powder",
                        0.002,
                        quat=rotation,
                    )
                    self.box(
                        body,
                        f"rib_{color}_{side}_{spoke}",
                        (0.058 * radial[0], y + side * 0.0029, 0.058 * radial[1]),
                        (0.029, 0.0017, 0.0024),
                        "graphite",
                        0.0006,
                        quat=rotation,
                    )
                self.turn(
                    f"spool_ring_{color}_{side}",
                    (
                        (0.034, -0.0008),
                        (0.040, -0.0008),
                        (0.040, 0.0008),
                        (0.034, 0.0008),
                    ),
                    48,
                )
                self.mesh(
                    body,
                    f"spool_ring_{color}_{side}",
                    f"spool_id_{color}_{side}",
                    (0, side * 0.032, 0),
                    color,
                    quat=Y_AXIS,
                )
            if fill:
                radius = sqrt(0.043**2 + fill * (0.072**2 - 0.043**2))
                profile = [(0.040, -0.025), (radius - 0.003, -0.025)]
                for j in range(29):
                    z = -0.0245 + j * 0.00175
                    profile.extend(((radius - 0.00046, z - 0.0008), (radius, z)))
                profile.extend(((radius - 0.002, 0.0258), (0.040, 0.0258)))
                self.turn(f"filament_{color}", profile, 72)
                self.mesh(
                    body,
                    f"filament_{color}",
                    f"filament_{color}",
                    (0, 0, 0),
                    color,
                    quat=Y_AXIS,
                )

    def plates(self):
        depth, width = PLATE_SIZE
        thickness = PLATE_THICKNESS
        grip_x = -depth / 2 - 0.031
        grip_z = 0.002
        grip_thickness = 0.017
        tilt = Rotation.from_euler("y", 1.32)
        standing = np.array((0.425, -0.432, TABLE_TOP + 0.162))
        fitted = np.add(PRINTER, (BED[0], BED[1], BED[2] + thickness / 2 + 0.00008))
        stand = self.spec.worldbody.add_body(
            name="plate_stand", pos=(0.442, standing[1], TABLE_TOP)
        )
        self.box(
            stand,
            "plate_stand_base",
            (0, 0, 0.012),
            (0.140, 0.318, 0.024),
            "graphite",
            0.008,
            solid=True,
        )
        self.box(
            stand,
            "plate_stand_inlay",
            (-0.021, 0, 0.026),
            (0.085, 0.242, 0.005),
            "liner",
            0.002,
        )
        for side in (-1, 1):
            for name, offset, size in (
                ("foot", (depth / 2 + 0.0068, 0, 0), (0.013, 0.040, 0.025)),
                ("guide", (0.108, 0, 0.009), (0.050, 0.038, 0.010)),
                ("back", (0.094, 0, -0.009), (0.086, 0.038, 0.010)),
            ):
                local = (
                    standing
                    - stand.pos
                    + tilt.apply((offset[0], side * 0.085, offset[2]))
                )
                self.box(
                    stand,
                    f"stand_{name}_{side}",
                    local,
                    size,
                    "satin" if name == "back" else "powder",
                    0.002,
                    solid=True,
                    quat=tilt.as_quat(scalar_first=True),
                )
            self.box(
                stand,
                f"stand_brace_{side}",
                (-0.039, side * 0.085, 0.034),
                (0.058, 0.037, 0.052),
                "powder",
                0.004,
                solid=True,
            )
        for name, center, rotation in (
            ("printed", fitted, (1, 0, 0, 0)),
            ("blank", standing, tilt.as_quat(scalar_first=True)),
        ):
            is_printed = name == "printed"
            mass = 0.29 if is_printed else 0.23
            body = self.spec.worldbody.add_body(
                name=f"plate_{name}",
                pos=center,
                quat=rotation,
                mass=mass,
                ipos=(0.004, 0, 0.010 if is_printed else 0),
                inertia=(0.0014, 0.0015, 0.0028),
                explicitinertial=1,
            )
            body.add_freejoint(name=f"plate_{name}")
            self.box(
                body,
                f"plate_{name}",
                (0, 0, 0),
                (depth, width, thickness),
                "steel",
                0.0006,
                solid=True,
                friction=(1.7, 0.012, 0.0004),
            )
            self.box(
                body,
                f"plate_{name}_coat",
                (0, 0, thickness / 2 + 0.00018),
                (depth - 0.006, width - 0.006, 0.00056),
                "pei",
                0.00016,
            )
            self.box(
                body,
                f"plate_{name}_tab",
                (-depth / 2 - 0.021, 0, 0),
                (0.047, 0.092, thickness),
                "steel",
                0.00065,
                solid=True,
            )
            self.box(
                body,
                f"plate_{name}_grip",
                (grip_x, 0, grip_z),
                (0.032, 0.094, grip_thickness),
                "rubber",
                0.004,
                solid=True,
                friction=(2.8, 0.018, 0.0006),
            )
            body.add_body(
                name=f"plate_{name}_mark",
                pos=(grip_x, 0, grip_z + grip_thickness / 2 + 0.00018),
                quat=yaw("z", -pi / 2),
            )
            body.add_body(
                name=f"plate_{name}_reverse",
                pos=(grip_x, 0, grip_z - grip_thickness / 2 - 0.00018),
                quat=(
                    Rotation.from_euler("z", -pi / 2) * Rotation.from_euler("x", pi)
                ).as_quat(scalar_first=True),
            )
            if is_printed:
                self.printed_part(body)

    def printed_part(self, body):
        self.turn(
            "bolt_boss",
            (
                (0.0066, 0.002),
                (0.0103, 0.002),
                (0.0113, 0.003),
                (0.0113, 0.021),
                (0.0103, 0.022),
                (0.0075, 0.022),
                (0.0066, 0.020),
            ),
            52,
        )
        for side in (-1, 1):
            y = side * 0.040
            self.mesh(body, "bolt_boss", f"print_boss_{side}", (0.021, y, 0), "print")
            self.proxy(
                body, f"print_boss_{side}", (0.021, y, 0.011), (0.021, 0.021, 0.019)
            )
            self.box(
                body,
                f"print_foot_{side}",
                (-0.008, y, 0.006),
                (0.042, 0.024, 0.009),
                "print",
                solid=True,
            )
            self.box(
                body,
                f"print_web_{side}",
                (-0.013, y, 0.028),
                (0.025, 0.012, 0.052),
                "print",
                solid=True,
            )
        self.box(
            body,
            "print_bridge",
            (-0.012, 0, 0.046),
            (0.027, 0.093, 0.022),
            "print",
            0.003,
            solid=True,
        )
        self.box(
            body,
            "print_crossbar",
            (0.018, 0, 0.007),
            (0.031, 0.059, 0.011),
            "print",
            solid=True,
        )
        for i in range(6):
            self.box(
                body,
                f"print_top_rib_{i}",
                (-0.012, -0.035 + i * 0.014, 0.058),
                (0.019, 0.002, 0.002),
                "print_edge",
                0.0006,
            )
        for i in range(13):
            self.box(
                body,
                f"print_layer_{i}",
                (-0.0257, 0, 0.038 + i * 0.0014),
                (0.00055, 0.084, 0.00037),
                "print_edge",
                0.00012,
            )
