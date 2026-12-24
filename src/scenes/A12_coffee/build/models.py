from itertools import pairwise, product
from math import cos, pi, sin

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
    "friction": (0.95, 0.009, 0.0005),
    "solref": (0.006, 1),
    "mass": 0,
}
CUP_GRIP = {"friction": (2.7, 0.020, 0.0005)}
HOOK_CONTACT = {"condim": 6, "friction": (0.95, 0.012, 0.003), "priority": 1}
FINISHES = {
    "enamel": ("#42635c", 0.15, 0.34),
    "panel_rim": ("#526660", 0.48, 0.34),
    "graphite": ("#262c2c", 0.19, 0.44),
    "rubber": ("#222725", 0.05, 0.89),
    "steel": ("#b4bcb9", 0.78, 0.31),
    "chrome": ("#d5ddd7", 0.85, 0.20),
    "drip_steel": ("#82928e", 0.62, 0.36),
    "glass": ("#132523", 0.12, 0.20),
    "waterline": ("#3e6866", 0.28, 0.25),
    "brass": ("#ba8c59", 0.67, 0.35),
    "ivory": ("#ece4d5", 0.06, 0.21),
    "jade": ("#84a498", 0.08, 0.24),
    "clay": ("#cd886f", 0.07, 0.25),
    "biscuit": ("#a88f77", 0.05, 0.66),
    "tray": ("#343c38", 0.08, 0.53),
}
WORKCELL_DEPTH_OFFSET = 0.075
MACHINE = (0.545 + WORKCELL_DEPTH_OFFSET, -0.025, TABLE_TOP)
DRIP = (MACHINE[0] - 0.117, MACHINE[1], TABLE_TOP + 0.0316)
OUTLET = (DRIP[0], DRIP[1], TABLE_TOP + 0.216)
RACK = (WORKCELL_DEPTH_OFFSET, 0, TABLE_TOP)
SERVE = (0.387 + WORKCELL_DEPTH_OFFSET, -0.339, TABLE_TOP + 0.012)
SERVE_SIZE = (0.227, 0.203)
DISPLAY_SIZE = (0.226, 0.064)
BUTTON_SIZE = (0.058, 0.026)
BUTTON_TRAVEL = 0.0045
BUTTON_NAMES = ("espresso", "lungo", "americano")
CUP_NAMES = ("ivory", "jade", "clay")
CUP_RADIUS = 0.0355
CUP_LIP = 0.074
CUP_PROFILE = (
    (0.024, 0.008),
    (0.027, 0.012),
    (0.030, 0.026),
    (0.032, 0.051),
    (0.033, CUP_LIP),
)
CUP_SHELL = (
    (0.023, 0),
    (0.028, 0.006),
    (0.031, 0.021),
    (0.034, 0.048),
    (CUP_RADIUS, CUP_LIP),
)


def tint(hex_color):
    return tuple(int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)) + (1,)


def quat(rotation):
    return rotation.as_quat(scalar_first=True)


class Models:
    def __init__(self, spec):
        self.spec = spec
        self.box_meshes = {}
        for name, (color, metallic, roughness) in FINISHES.items():
            spec.add_material(
                name=name, rgba=tint(color), metallic=metallic, roughness=roughness
            )

    def box(self, body, name, center, size, finish, bevel=0.003, *, solid=False):
        size = tuple(size)
        key = (size, min(bevel, min(size) * 0.32))
        if key not in self.box_meshes:
            mesh = f"chamfer_{len(self.box_meshes)}"
            self.spec.add_mesh(name=mesh, **beveled_mesh(*key))
            self.box_meshes[key] = mesh
        body.add_geom(
            name=name,
            pos=center,
            type=GEOM.mjGEOM_MESH,
            meshname=self.box_meshes[key],
            material=finish,
            **VISUAL,
        )
        if solid:
            self.proxy(body, name, center, size)

    def proxy(self, body, name, center, size, **properties):
        return body.add_geom(
            name=f"{name}_contact",
            pos=center,
            type=GEOM.mjGEOM_BOX,
            size=np.asarray(size) / 2,
            **(CONTACT | properties),
        )

    def cylinder(self, body, name, center, radius, height, finish):
        body.add_geom(
            name=name,
            pos=center,
            size=(radius, height / 2),
            type=GEOM.mjGEOM_CYLINDER,
            material=finish,
            **VISUAL,
        )

    def capsule(self, body, name, start, end, radius, finish=None, **properties):
        body.add_geom(
            name=name,
            fromto=(*start, *end),
            size=(radius,),
            type=GEOM.mjGEOM_CAPSULE,
            **(VISUAL | {"material": finish} if finish else CONTACT | properties),
        )

    def mesh(self, name, sections):
        vertices = np.asarray(sections)
        rings, sides, _ = vertices.shape
        faces = []
        for j in range(rings - 1):
            for i in range(sides):
                a, b = j * sides + i, j * sides + (i + 1) % sides
                faces.extend(((a, b, b + sides), (a, b + sides, a + sides)))
        self.spec.add_mesh(
            name=name,
            uservert=vertices.ravel(),
            userface=np.ravel(faces),
            inertia=mujoco.mjtMeshInertia.mjMESH_INERTIA_CONVEX,
        )

    def turn(self, name, profile):
        angle = np.arange(72) * (2 * pi / 72)
        self.mesh(
            name, [[(r * cos(a), r * sin(a), z) for a in angle] for r, z in profile]
        )

    def mugs(self):
        self.turn(
            "porcelain_body",
            (
                (0.0001, 0.0032),
                (0.023, 0.0032),
                (0.026, 0.004),
                (*CUP_SHELL[1],),
                *CUP_SHELL[2:-1],
                (0.0354, 0.0715),
                (0.0357, 0.073),
                (0.0354, 0.0742),
                (0.0346, 0.0747),
                (0.0336, 0.0745),
                *reversed(CUP_PROFILE),
                (0.021, 0.0075),
                (0.0001, 0.0075),
            ),
        )
        self.turn(
            "ceramic_foot",
            (
                (0.021, 0.0033),
                (0.0218, 0.0008),
                (0.0228, 0.0001),
                (0.0255, 0.0001),
                (0.0265, 0.0008),
                (0.0268, 0.004),
                (0.0263, 0.0046),
            ),
        )
        reach, rise, sweep, arc = 0.031, 0.025, 0.0025, 1.66
        angle = np.linspace(-arc, arc, 34)
        centers = np.column_stack(
            (
                0.034 + reach * np.cos(angle) + sweep * np.sin(angle),
                np.zeros(len(angle)),
                0.039 + rise * np.sin(angle),
            )
        )
        across = np.linspace(0, 2 * pi, 20, endpoint=False)
        sections = []
        for index, (a, center) in enumerate(zip(angle, centers, strict=True)):
            thickness = 0.0056 + 0.0007 * (abs(a) / arc) ** 3
            normal = np.array((rise * cos(a), 0, reach * sin(a) - sweep * cos(a)))
            normal /= np.linalg.norm(normal)
            if index in (0, len(angle) - 1):
                thickness = 0.0005
            sections.append(
                [
                    center
                    + thickness * (cos(b) * normal + sin(b) * np.array((0, 1.12, 0)))
                    for b in across
                ]
            )
        self.mesh("porcelain_handle", sections)

        rack = self.spec.worldbody.add_body(name="cup_rack", pos=RACK)
        self.box(
            rack,
            "rack_foot",
            (0.510, 0.334, 0.009),
            (0.151, 0.378, 0.018),
            "graphite",
            0.009,
            solid=True,
        )
        self.box(
            rack, "rack_inlay", (0.520, 0.334, 0.019), (0.120, 0.354, 0.004), "enamel"
        )
        for i, y in enumerate((0.161, 0.507)):
            self.box(
                rack,
                f"rack_post_{i}",
                (0.556, y, 0.109),
                (0.020, 0.020, 0.180),
                "enamel",
                0.004,
                solid=True,
            )
            self.box(
                rack,
                f"rack_join_{i}",
                (0.556, y, 0.026),
                (0.027, 0.027, 0.016),
                "brass",
            )
        self.box(
            rack,
            "rack_bar",
            (0.552, 0.334, 0.191),
            (0.025, 0.372, 0.024),
            "enamel",
            0.005,
            solid=True,
        )

        for name, y in zip(CUP_NAMES, (0.230, 0.352, 0.474), strict=True):
            hook_x, hook_y, hook_z = 0.433, y - 0.042, 0.175
            path = (
                (0.542, hook_y, 0.191),
                (0.470, hook_y, 0.191),
                (0.461, hook_y, hook_z),
                (0.424, hook_y, hook_z - 0.003),
                (0.410, hook_y, hook_z),
                (0.406, hook_y, hook_z + 0.010),
            )
            for i, (start, end) in enumerate(pairwise(path)):
                self.capsule(rack, f"{name}_hook_{i}", start, end, 0.0035, "chrome")
                self.capsule(
                    rack, f"{name}_hook_{i}_contact", start, end, 0.0035, **HOOK_CONTACT
                )
            tilt = Rotation.from_euler("z", -90, degrees=True) * Rotation.from_euler(
                "y", -13, degrees=True
            )
            origin = np.add(RACK, (hook_x, hook_y, hook_z)) - tilt.apply(
                (0.042, 0, 0.051)
            )
            cup = self.spec.worldbody.add_body(
                name=f"cup_{name}",
                pos=origin,
                quat=quat(tilt),
                mass=0.245,
                ipos=(0.005, 0, 0.035),
                inertia=(0.00021, 0.00023, 0.00021),
                explicitinertial=True,
            )
            cup.add_freejoint(name=f"cup_{name}")
            for part, finish in (("body", name), ("handle", name), ("foot", "biscuit")):
                cup.add_geom(
                    name=f"cup_{name}_{part}",
                    type=GEOM.mjGEOM_MESH,
                    meshname=f"porcelain_{part}" if part != "foot" else "ceramic_foot",
                    material=finish,
                    **VISUAL,
                )
            cup.add_geom(
                name=f"cup_{name}_base_contact",
                type=GEOM.mjGEOM_CYLINDER,
                pos=(0, 0, 0.0055),
                size=(0.0265, 0.0055),
                **CONTACT,
            )
            for i in range(14):
                a = 2 * pi * i / 14
                r = 0.0313
                self.proxy(
                    cup,
                    f"{name}_wall_{i}",
                    (r * cos(a), r * sin(a), 0.042),
                    (0.0046, 0.0148, 0.063),
                    quat=quat(
                        Rotation.from_euler("z", a) * Rotation.from_euler("y", 0.100)
                    ),
                    **CUP_GRIP,
                )
            for i, (start, end) in enumerate(pairwise(centers[::3])):
                self.capsule(
                    cup, f"{name}_handle_contact_{i}", start, end, 0.0056, **CUP_GRIP
                )

    def machine(self):
        machine = self.spec.worldbody.add_body(name="coffee_machine", pos=MACHINE)
        for i, (x, y) in enumerate(product((-0.122, 0.120), (-0.121, 0.121))):
            self.cylinder(machine, f"foot_{i}", (x, y, 0.0045), 0.017, 0.009, "rubber")
        self.box(
            machine,
            "chassis",
            (-0.013, 0, 0.016),
            (0.339, 0.309, 0.024),
            "graphite",
            0.008,
            solid=True,
        )
        self.box(
            machine,
            "back",
            (0.076, 0, 0.172),
            (0.168, 0.294, 0.318),
            "graphite",
            0.013,
            solid=True,
        )
        self.box(
            machine,
            "left_shell",
            (0.047, 0.140, 0.172),
            (0.217, 0.027, 0.318),
            "enamel",
            0.012,
            solid=True,
        )
        self.box(
            machine,
            "right_shell",
            (0.035, -0.139, 0.172),
            (0.192, 0.027, 0.318),
            "enamel",
            0.012,
            solid=True,
        )
        self.box(
            machine,
            "rear_trim",
            (0.156, 0, 0.186),
            (0.010, 0.288, 0.275),
            "enamel",
            0.005,
        )
        self.box(
            machine,
            "upper_head",
            (-0.061, 0, 0.273),
            (0.182, 0.301, 0.118),
            "enamel",
            0.015,
            solid=True,
        )
        self.box(
            machine,
            "head_steel",
            (-0.087, 0, 0.222),
            (0.131, 0.265, 0.019),
            "steel",
            0.006,
        )
        self.box(
            machine, "crown", (0.011, 0, 0.333), (0.279, 0.299, 0.017), "enamel", 0.008
        )
        self.box(
            machine,
            "bean_cover",
            (0.039, 0.052, 0.344),
            (0.129, 0.110, 0.011),
            "graphite",
            0.005,
        )
        self.box(
            machine,
            "bean_lid_grip",
            (0.012, 0.052, 0.351),
            (0.027, 0.056, 0.005),
            "panel_rim",
        )
        self.box(
            machine,
            "vent_inset",
            (0.051, -0.063, 0.343),
            (0.139, 0.085, 0.006),
            "rubber",
            0.003,
        )
        for i in range(9):
            self.box(
                machine,
                f"vent_{i}",
                (0.001 + i * 0.013, -0.063, 0.346),
                (0.004, 0.070, 0.0025),
                "drip_steel",
            )

        self.box(
            machine,
            "tank_window",
            (0.101, -0.151, 0.172),
            (0.101, 0.012, 0.236),
            "glass",
            0.005,
        )
        self.box(
            machine,
            "tank_fill",
            (0.096, -0.158, 0.137),
            (0.073, 0.003, 0.135),
            "waterline",
            0.001,
        )
        for i in range(5):
            self.box(
                machine,
                f"tank_tick_{i}",
                (0.073, -0.160, 0.091 + i * 0.027),
                (0.017, 0.001, 0.0017),
                "steel",
                0.0004,
            )
        self.box(
            machine,
            "tank_cap",
            (0.099, -0.145, 0.296),
            (0.112, 0.024, 0.014),
            "graphite",
        )
        self.box(
            machine,
            "bay_panel",
            (-0.011, 0, 0.116),
            (0.012, 0.216, 0.175),
            "drip_steel",
            0.004,
            solid=True,
        )
        for i in range(6):
            self.box(
                machine,
                f"bay_rib_{i}",
                (-0.019, (i - 2.5) * 0.025, 0.119),
                (0.0035, 0.004, 0.151),
                "steel",
            )

        dx = DRIP[0] - MACHINE[0]
        self.box(
            machine,
            "drip_plate",
            (dx + 0.009, 0, 0.027),
            (0.177, 0.247, 0.006),
            "rubber",
            0.005,
        )
        self.proxy(
            machine,
            "drip_plate",
            (dx + 0.009, 0, DRIP[2] - TABLE_TOP - 0.003),
            (0.177, 0.247, 0.006),
        )
        for i in range(15):
            y = (i - 7) * 0.014
            self.box(
                machine,
                f"drip_slit_{i}",
                (dx + 0.009, y, 0.03065),
                (0.145, 0.0055, 0.0018),
                "drip_steel",
            )
        self.box(
            machine,
            "drip_front",
            (dx - 0.078, 0, 0.023),
            (0.010, 0.254, 0.014),
            "steel",
        )
        self.box(
            machine,
            "drip_tab",
            (dx - 0.084, 0, 0.025),
            (0.005, 0.037, 0.0045),
            "graphite",
        )
        for i in (-1, 1):
            for j in (-1, 1):
                self.box(
                    machine,
                    f"cup_guide_{i}_{j}",
                    (dx + i * 0.040, j * 0.032, 0.0314),
                    (0.011, 0.002, 0.0012),
                    "brass",
                    0.0004,
                )
        self.box(
            machine,
            "dispenser",
            (dx + 0.018, 0, 0.236),
            (0.090, 0.105, 0.032),
            "graphite",
            0.008,
            solid=True,
        )
        self.box(
            machine,
            "dispenser_face",
            (dx - 0.027, 0, 0.237),
            (0.007, 0.097, 0.026),
            "steel",
            0.002,
        )
        self.cylinder(machine, "nozzle_collar", (dx, 0, 0.220), 0.012, 0.008, "chrome")
        self.cylinder(machine, "nozzle_end", (dx, 0, 0.2167), 0.0075, 0.004, "graphite")
        self.cylinder(
            machine, "nozzle_opening", (dx, 0, 0.2146), 0.0038, 0.0008, "rubber"
        )
        self.spec.worldbody.add_body(name="coffee_nozzle", pos=OUTLET)
        self.controls(machine)

    def controls(self, machine):
        angle = 13 * pi / 180
        tilt = Rotation.from_matrix(
            ((0, sin(angle), -cos(angle)), (-1, 0, 0), (0, cos(angle), sin(angle)))
        )
        fascia = machine.add_body(
            name="fascia", pos=(-0.151, 0, 0.267), quat=quat(tilt)
        )
        self.box(
            fascia,
            "fascia_frame",
            (0, 0, 0),
            (0.296, 0.137, 0.024),
            "panel_rim",
            0.008,
            solid=True,
        )
        self.box(
            fascia,
            "fascia_glass",
            (0, 0, 0.013),
            (0.279, 0.119, 0.007),
            "graphite",
            0.004,
        )
        display = fascia.add_body(name="coffee_display", pos=(0, 0.022, 0.0195))
        self.box(
            display,
            "display_bezel",
            (0, 0, -0.0015),
            (0.235, 0.072, 0.006),
            "glass",
            0.002,
        )
        for x, name in zip((-0.083, 0, 0.083), BUTTON_NAMES, strict=True):
            self.box(
                fascia,
                f"{name}_socket",
                (x, -0.042, 0.018),
                (0.064, 0.031, 0.005),
                "rubber",
            )
            button = fascia.add_body(name=f"button_{name}", pos=(x, -0.042, 0.023))
            button.add_joint(
                name=f"button_{name}",
                type=mujoco.mjtJoint.mjJNT_SLIDE,
                axis=(0, 0, -1),
                limited=True,
                range=(0, BUTTON_TRAVEL),
                stiffness=420,
                damping=2.5,
                armature=0.009,
                solref_limit=(0.005, 1),
            )
            self.box(
                button, f"{name}_key", (0, 0, 0), (*BUTTON_SIZE, 0.008), "steel", 0.002
            )
            self.proxy(
                button, f"{name}_key", (0, 0, 0), (*BUTTON_SIZE, 0.008), mass=0.015
            )
        for x in (-0.130, 0.130):
            self.box(
                fascia,
                f"fascia_acc_{x}",
                (x, 0.022, 0.0175),
                (0.002, 0.053, 0.002),
                "brass",
            )

    def serving_tray(self):
        x, y, z = SERVE
        tray = self.spec.worldbody.add_body(name="serving_tray", pos=(x, y, z))
        depth, width = SERVE_SIZE
        base_size = (depth + 0.016, width + 0.016)
        self.box(
            tray,
            "tray_body",
            (0, 0, -0.00725),
            (*base_size, 0.0095),
            "tray",
            0.005,
        )
        self.proxy(tray, "tray_body", (0, 0, -0.006), (*base_size, 0.012))
        self.box(
            tray,
            "tray_mat",
            (0, 0, -0.0015),
            (depth - 0.006, width - 0.006, 0.003),
            "enamel",
        )
        for i in range(17):
            self.box(
                tray,
                f"tray_ridge_{i}",
                (0, (i - 8) * 0.0105, 0.0001),
                (depth - 0.022, 0.001, 0.0006),
                "tray",
                0.00015,
            )
        outer_x, outer_y = depth / 2 + 0.008, width / 2 + 0.008
        inner_x, inner_y = depth / 2 - 0.002, width / 2 - 0.002
        bevel = 0.002
        rim_sections = (
            (outer_x, outer_y, 0.005, -0.004),
            (outer_x, outer_y, 0.005, 0.0135 - bevel),
            (outer_x - bevel, outer_y - bevel, 0.004, 0.0135),
            (inner_x + bevel, inner_y + bevel, 0.003, 0.0135),
            (inner_x, inner_y, 0.002, 0.0135 - bevel),
            (inner_x, inner_y, 0.002, -0.004),
            (outer_x, outer_y, 0.005, -0.004),
        )
        self.mesh(
            "tray_rim",
            [
                [
                    (px, py, height)
                    for px, py in (
                        (-a + c, -b),
                        (a - c, -b),
                        (a, -b + c),
                        (a, b - c),
                        (a - c, b),
                        (-a + c, b),
                        (-a, b - c),
                        (-a, -b + c),
                    )
                ]
                for a, b, c, height in rim_sections
            ],
        )
        tray.add_geom(
            name="tray_rim",
            type=GEOM.mjGEOM_MESH,
            meshname="tray_rim",
            material="tray",
            **VISUAL,
        )
        for axis, span, other in ((0, depth, width), (1, width, depth)):
            for side in (-1, 1):
                pos = (
                    (side * (span / 2 + 0.003), 0)
                    if axis == 0
                    else (0, side * (span / 2 + 0.003))
                )
                size = (
                    (0.010, other + 0.014, 0.017)
                    if axis == 0
                    else (other, 0.010, 0.017)
                )
                self.proxy(tray, f"tray_lip_{axis}_{side}", (*pos, 0.005), size)
        for side in (-1, 1):
            y = side * (width / 2 + 0.008)
            for i, x in enumerate((-0.044, 0.044)):
                self.box(
                    tray,
                    f"tray_grip_riser_{side}_{i}",
                    (x, y, 0.012),
                    (0.015, 0.015, 0.018),
                    "brass",
                )
            self.box(
                tray,
                f"tray_grip_{side}",
                (0, y, 0.022),
                (0.104, 0.015, 0.010),
                "brass",
                0.003,
            )
