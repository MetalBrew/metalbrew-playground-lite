import xml.etree.ElementTree as ET
from itertools import pairwise
from math import pi
from pathlib import Path
from typing import ClassVar

import mujoco
from PIL import Image, ImageDraw, ImageEnhance

from ..basic_operation.scene import BasicOperationScene

ASSETS = Path(__file__).with_name("assets")
TOOLBOX_X, TOOLBOX_Y = 0.467, 0.204
TOOLBOX_TOP = 0.814
TOOLBOX_HALF = (0.085, 0.099, 0.037)
SCANNER_STAND = (0.468, 0.264, TOOLBOX_TOP + 0.001)
SCANNER_HOME = (*SCANNER_STAND[:2], SCANNER_STAND[2] + 0.015)
PAPER_CENTER = (
    TOOLBOX_X - 0.035,
    -TOOLBOX_Y - TOOLBOX_HALF[1] + 0.005,
    TOOLBOX_TOP + 0.001,
)
PAPER_SIZE = (0.169, 0.066)
PAPER_GRAMMAGE = 0.090
PAPER_THICKNESS = 0.00013
SCISSOR_READY = 12
SCISSOR_CARRY = 45
SCISSOR_LIMIT = 47
SCISSOR_HEEL = 0.0118
SCISSOR_TIP = 0.13687
SCISSOR_BLADE_START = 0.011
SCISSOR_CLEARANCE = 0.00036
SCISSOR_HANDLE = 512
WOOD = ASSETS.parent.parent / "tangram/assets/wood.png"
CARTON_ATLAS = (4, 2, 128, 4)


def carton_texture():
    columns, rows, tile, gutter = CARTON_ATLAS
    image = Image.new("RGB", (columns * tile, rows * tile), "#d4b48e")
    ink = ImageDraw.Draw(image)
    on_top = (5 % columns * tile, 5 // columns * tile)
    wrap = gutter + tile // 5
    for x, y, length in ((2 * tile, 0, wrap), (3 * tile, 0, wrap), (*on_top, tile)):
        center = x + tile // 2
        end = y + length - 1
        ink.rectangle((center - 10, y, center + 10, end), fill="#e2c49d")
        ink.line((center - 10, y, center - 10, end), fill="#c4a280")
        ink.line((center + 10, y, center + 10, end), fill="#cfad88")
        if length < tile:
            ink.line((center - 10, end, center + 10, end), fill="#c4a280")
    return image


def scissor_hulls(spec):
    bands = [
        -0.046,
        -0.040,
        -0.033,
        -0.024,
        -0.013,
        -0.004,
        SCISSOR_BLADE_START,
        0.138,
    ]
    for part, name in (("fixed-blade", "scissors"), ("moving-blade", "scissor-jaw")):
        body = spec.body(name)
        vertices, faces = [], []
        for line in (ASSETS / (part + ".obj")).read_text().splitlines():
            if line.startswith("v "):
                vertices.append(tuple(map(float, line.split()[1:])))
            elif line.startswith("f "):
                faces.append([vertices[int(i) - 1] for i in line.split()[1:]])
        for i, (lo, hi) in enumerate(pairwise(bands)):
            points = set()
            for face in faces:
                for value, sign in ((lo, 1), (hi, -1)):
                    clipped = []
                    for a, b in zip(face, face[1:] + face[:1], strict=True):
                        da, db = (a[1] - value) * sign, (b[1] - value) * sign
                        if da >= 0:
                            clipped.append(a)
                        if da * db < 0:
                            t = da / (da - db)
                            clipped.append(
                                tuple(
                                    x + t * (y - x) for x, y in zip(a, b, strict=True)
                                )
                            )
                    face = clipped
                points.update(face)
            hull = f"{part}-hull-{i}"
            spec.add_mesh(name=hull, uservert=[x for p in sorted(points) for x in p])
            body.add_geom(
                name=hull,
                type=mujoco.mjtGeom.mjGEOM_MESH,
                meshname=hull,
                mass=0.006 if i < 3 else 0.0025 if lo < SCISSOR_BLADE_START else 0.0045,
                contype=SCISSOR_HANDLE if i < 4 else 128,
                conaffinity=447 if i < 4 else 511,
                condim=6 if i < 4 else 4,
                group=3,
                friction=(1.45, 0.012, 0.0014),
                solref=(0.003, 1),
                solimp=(0.96, 0.99, 0.0005, 0.5, 2),
            )

        side = 1 if name == "scissors" else -1
        rail = f"{part}-grip"
        spec.add_mesh(
            name=rail,
            uservert=[
                v
                for z in (-0.0058, 0.0188)
                for x, y in (
                    (0.012, -0.040),
                    (0.018, -0.040),
                    (0.020, -0.027),
                    (0.013, -0.027),
                )
                for v in (side * x, y, z)
            ],
        )
        body.add_geom(
            name=rail,
            type=mujoco.mjtGeom.mjGEOM_MESH,
            meshname=rail,
            material="steel",
            mass=0.003,
            contype=SCISSOR_HANDLE,
            conaffinity=447,
            condim=6,
            group=1,
            friction=(1.65, 0.015, 0.0015),
            solref=(0.003, 1),
            solimp=(0.96, 0.99, 0.0005, 0.5, 2),
        )


def workcell():
    toolbox_size = " ".join(map(str, TOOLBOX_HALF))
    toolboxes = "".join(
        f'''
      <body name="{side}-toolbox" pos="{TOOLBOX_X} {y} {TOOLBOX_TOP - TOOLBOX_HALF[2]}">
        <geom name="{side}-toolbox" class="box" size="{toolbox_size}" material="toolbox"/>
      </body>'''
        for side, y in (("left", TOOLBOX_Y), ("right", -TOOLBOX_Y))
    )
    xml = ET.fromstring(f"""<mujoco>
    <asset>
      <texture name="bench_wood" type="2d"/>
      <texture name="carton_tape_uv" type="2d"/>
      <material name="table" texture="bench_wood" rgba=".69 .61 .52 1" metallic="0" roughness=".86"/>
      <material name="kraft" texture="carton_tape_uv" rgba="1 1 1 1" metallic="0" roughness=".86"/>
      <material name="toolbox" rgba=".45 .68 .83 1" metallic="0" roughness=".86"/>
      <material name="steel" rgba=".67 .70 .74 1" metallic=".75" roughness=".54"/>
      <material name="shell" rgba=".15 .19 .24 1" metallic="0" roughness=".7"/>
      <material name="rubber" rgba=".058 .072 .086 1" metallic="0" roughness=".85"/>
      <material name="trigger" rgba=".77 .26 .13 1" metallic="0" roughness=".64"/>
      <material name="window" rgba=".15 .24 .29 1" metallic=".1" roughness=".29"/>
    </asset>
    <default>
      <default class="box"><geom type="box" contype="128" conaffinity="511" condim="4" friction=".65 .005 .0001" solref=".006 1"/></default>
      <default class="proxy"><geom type="box" group="3" contype="128" conaffinity="511" condim="4" friction="1.25 .005 .0001" solref=".006 1"/></default>
      <default class="visual"><geom contype="0" conaffinity="0" mass="0" group="1"/></default>
    </default>
    <worldbody>
      <geom name="tabletop" class="box" pos=".49 0 .715" size=".41 .625 .025" material="table"/>
      <geom class="box" pos=".14 -.565 .36" size=".022 .022 .36" material="shell"/>
      <geom class="box" pos=".84 -.565 .36" size=".022 .022 .36" material="shell"/>
      <geom class="box" pos=".14 .565 .36" size=".022 .022 .36" material="shell"/>
      <geom class="box" pos=".84 .565 .36" size=".022 .022 .36" material="shell"/>
      <body name="carton" pos=".484 0 .793">
        <freejoint name="carton"/>
        <geom name="carton" class="box" size=".105 .078 .053" mass=".32" material="kraft"/>
      </body>
      {toolboxes}
      <body name="scissors" pos=".407 .158 {TOOLBOX_TOP + 0.007}" euler="0 0 -102">
        <freejoint name="scissors"/>
        <body name="scissor-jaw" euler="0 0 {-SCISSOR_READY}">
          <joint name="scissor-hinge" type="hinge" axis="0 0 -1" range="0 {SCISSOR_LIMIT}" ref="{SCISSOR_READY}" springref="{SCISSOR_READY}" stiffness=".34" damping=".007" armature=".000025" solreflimit=".002 1"/>
        </body>
        <body name="spring-visual"/>
      </body>
      <body name="scanner-stand" pos="{" ".join(map(str, SCANNER_STAND))}" euler="0 0 90">
        <geom name="scanner-stand" class="proxy" pos="0 -.001 .007" size=".013 .014 .007"/>
      </body>
      <body name="scanner" pos="{" ".join(map(str, SCANNER_HOME))}" euler="0 0 90">
        <freejoint name="scanner"/>
        <geom name="scanner-handle" class="proxy" pos="0 .006 .039" size=".010 .012 .036" mass=".052"/>
        <geom name="scanner-head" class="proxy" pos="0 .002 .097" size=".021 .030 .021" mass=".054"/>
      </body>
    </worldbody>
    </mujoco>""")
    world, assets = xml.find("worldbody"), xml.find("asset")
    parts = {
        "fixed-blade": ("scissors", "steel"),
        "moving-blade": ("scissor-jaw", "steel"),
        "spring": ("spring-visual", "steel"),
        "scanner": ("scanner", "shell"),
        "button": ("scanner", "trigger"),
        "monitor": ("scanner", "window"),
        "stand": ("scanner-stand", "rubber"),
    }
    for name, (body, material) in parts.items():
        ET.SubElement(
            assets,
            "mesh",
            name=name,
            file=str(ASSETS / (name + ".obj")),
            inertia="shell",
            smoothnormal="true",
        )
        ET.SubElement(
            world.find(f".//body[@name='{body}']"),
            "geom",
            name=f"visual-{name}",
            type="mesh",
            mesh=name,
            material=material,
            **{"class": "visual"},
        )
    spec = mujoco.MjSpec.from_string(ET.tostring(xml, encoding="unicode"))
    scissor_hulls(spec)
    with Image.open(WOOD) as image:
        wood = ImageEnhance.Contrast(image).enhance(0.37)
    for name, image in (("bench_wood", wood), ("carton_tape_uv", carton_texture())):
        texture = spec.texture(name)
        texture.width, texture.height = image.size
        texture.nchannel = 3
        texture.data = image.tobytes()
    return spec


class ShippingLabelScene(BasicOperationScene):
    box_texture_atlases: ClassVar = {"objects/carton": CARTON_ATLAS}

    def configure_spec(self, spec):
        for side in ("left", "right"):
            spec.add_equality(
                name=f"scissor-seat-{side}",
                type=mujoco.mjtEq.mjEQ_WELD,
                objtype=mujoco.mjtObj.mjOBJ_BODY,
                name1=f"{side}_wrist_pitch_link",
                name2="objects/scissors",
                active=False,
                solref=(0.016, 1),
                solimp=(0.86, 0.96, 0.002, 0.5, 2),
                data=(0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0.035, 1),
            )
            for finger in ("left", "right"):
                sign = 1 if side != finger else -1
                name = f"{side}/dm_{side}_gripper_{finger}_finger"
                spec.body(name).add_geom(
                    name=f"{side}/scissor-{finger}-pad",
                    type=mujoco.mjtGeom.mjGEOM_BOX,
                    pos=(0.04045, sign * 0.0112, 0.0002),
                    size=(0.0075, 0.002, 0.0058),
                    contype=0,
                    conaffinity=SCISSOR_HANDLE,
                    group=3,
                    mass=0,
                    condim=3,
                    priority=1,
                    friction=(0.32, 0.004, 0.0001),
                    solref=(0.004, 1),
                )

    def __init__(self):
        super().__init__(
            grippers=True,
            environment=workcell(),
            object_names=("carton", "scissors", "scanner"),
        )
        self.scissor_seats = [
            self.model.equality(f"scissor-seat-{side}").id for side in ("left", "right")
        ]
        self.model.opt.solver = mujoco.mjtSolver.mjSOL_NEWTON
        self.model.opt.iterations = 48
        self.model.opt.tolerance = 1e-8
        hinge = self.model.joint("objects/scissor-hinge")
        self.object_q = [*self.object_q, int(hinge.qposadr[0])]
        self.object_v = [*self.object_v, int(hinge.dofadr[0])]

    def shipping_metadata(self):
        model = self.model
        geom = lambda n: model.geom("objects/" + n).id
        body = lambda n: model.body("objects/" + n).id
        fingers = []
        for side in ("left", "right"):
            fingers.append(
                [
                    [
                        g
                        for g in range(model.ngeom)
                        if model.geom(g).name.startswith(
                            f"{side}/dm_{side}_gripper_{finger}_finger"
                        )
                        and model.geom_contype[g]
                    ]
                    for finger in ("left", "right")
                ]
            )
        return {
            "paper": {
                "position": PAPER_CENTER,
                "yaw": -pi / 2,
                "size": PAPER_SIZE,
                "grammage": PAPER_GRAMMAGE,
                "thickness": PAPER_THICKNESS,
            },
            "paperSupport": [
                geom(n) for n in ("tabletop", "left-toolbox", "right-toolbox")
            ],
            "paperTools": [
                geom(f"{part}-hull-{i}")
                for part in ("fixed-blade", "moving-blade")
                for i in range(7)
            ]
            + [geom(f"{part}-grip") for part in ("fixed-blade", "moving-blade")],
            "carton": geom("carton"),
            "scanner": body("scanner"),
            "scannerGeoms": [geom("scanner-handle"), geom("scanner-head")],
            "scannerHome": SCANNER_HOME,
            "scissors": body("scissors"),
            "scissorHandles": [
                geom(f"{part}-hull-{i}")
                for part in ("fixed-blade", "moving-blade")
                for i in range(4)
            ]
            + [geom(f"{part}-grip") for part in ("fixed-blade", "moving-blade")],
            "jaw": body("scissor-jaw"),
            "spring": geom("visual-spring"),
            "hinge": int(model.joint("objects/scissor-hinge").qposadr[0]),
            "scissorSeats": self.scissor_seats,
            "scissorPads": [
                [
                    model.geom(f"{side}/scissor-{finger}-pad").id
                    for finger in ("left", "right")
                ]
                for side in ("left", "right")
            ],
            "scissorAngles": [SCISSOR_READY, SCISSOR_CARRY],
            "scissorEdges": [
                [
                    [0.000191, SCISSOR_HEEL, -SCISSOR_CLEARANCE],
                    [0.000191, SCISSOR_TIP, -SCISSOR_CLEARANCE],
                ],
                [
                    [-0.000191, SCISSOR_HEEL, SCISSOR_CLEARANCE],
                    [-0.000191, SCISSOR_TIP, SCISSOR_CLEARANCE],
                ],
            ],
            "scissorSpring": [[0.0128, -0.02385, 0.0], [-0.0128, -0.02385, 0.0]],
            "fingers": fingers,
        }
