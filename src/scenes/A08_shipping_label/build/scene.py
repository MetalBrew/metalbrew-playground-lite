import xml.etree.ElementTree as ET
from itertools import pairwise
from math import pi
from pathlib import Path
from typing import ClassVar

import mujoco
from PIL import Image, ImageDraw

from ...shared.build.references import bindings, ref
from ...shared.build.robot.scene import RobotScene
from ...shared.build.scanner.model import add_scanner, scanner_metadata
from ...shared.build.worktable import add_worktable

ASSETS = Path(__file__).with_name("assets")
TOOLBOX_X, TOOLBOX_Y = 0.467, 0.204
TOOLBOX_TOP = 0.814
TOOLBOX_HALF = (0.085, 0.099, 0.037)
SCANNER_STAND = (0.468, 0.264, TOOLBOX_TOP + 0.001)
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
      <texture name="carton_tape_uv" type="2d"/>
      <material name="kraft" texture="carton_tape_uv" rgba="1 1 1 1" metallic="0" roughness=".86"/>
      <material name="toolbox" rgba=".45 .68 .83 1" metallic="0" roughness=".86"/>
      <material name="steel" rgba=".67 .70 .74 1" metallic=".75" roughness=".54"/>
    </asset>
    <default>
      <default class="box"><geom type="box" contype="128" conaffinity="511" condim="4" friction=".65 .005 .0001" solref=".006 1"/></default>
      <default class="proxy"><geom type="box" group="3" contype="128" conaffinity="511" condim="4" friction="1.25 .005 .0001" solref=".006 1"/></default>
      <default class="visual"><geom contype="0" conaffinity="0" mass="0" group="1"/></default>
    </default>
    <worldbody>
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
    </worldbody>
    </mujoco>""")
    world, assets = xml.find("worldbody"), xml.find("asset")
    parts = {
        "fixed-blade": ("scissors", "steel"),
        "moving-blade": ("scissor-jaw", "steel"),
        "spring": ("spring-visual", "steel"),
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
    add_scanner(spec, SCANNER_STAND)
    scissor_hulls(spec)
    image = carton_texture()
    texture = spec.texture("carton_tape_uv")
    texture.width, texture.height = image.size
    texture.nchannel = 3
    texture.data = image.tobytes()
    add_worktable(
        spec,
        "wood",
        contact={
            "contype": 128,
            "conaffinity": 511,
            "condim": 4,
            "friction": (0.65, 0.005, 0.0001),
            "solref": (0.006, 1),
        },
    )
    return spec


class ShippingLabelScene(RobotScene):
    camera: ClassVar = {
        "position": [1.26, 1.72, 1.16],
        "target": [0.40, 0.88, 0.02],
    }
    gripper_home_offset = (-0.05, 0, 0.08)
    hand_home_offset = (-0.24, 0, 0.105)

    box_texture_atlases: ClassVar = {"objects/carton": CARTON_ATLAS}

    def configure_mounts(self, mounts):
        from xml.etree import ElementTree as ET

        for side in ("left", "right"):
            for part in ("thumb", "index_finger"):
                ET.SubElement(
                    mounts,
                    "contact-mask",
                    body=f"{side}/{side[0]}_{part}_tip_sensor_frame",
                    bits=str(SCISSOR_HANDLE),
                )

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
            if not self.grippers:
                for geom in spec.geoms:
                    if geom.contype and geom.parent.name in (
                        f"{side}/{side[0]}_thumb_tip_sensor_frame",
                        f"{side}/{side[0]}_index_finger_tip_sensor_frame",
                    ):
                        geom.conaffinity |= SCISSOR_HANDLE
                continue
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

    def __init__(self, *, grippers=True):
        super().__init__(
            grippers=grippers,
            environment=workcell(),
            object_names=("carton", "scissors", "scanner"),
        )
        self.model.opt.solver = mujoco.mjtSolver.mjSOL_NEWTON
        self.model.opt.iterations = 48
        self.model.opt.tolerance = 1e-8
        hinge = self.model.joint("objects/scissor-hinge")
        self.object_q = [*self.object_q, int(hinge.qposadr[0])]
        self.object_v = [*self.object_v, int(hinge.dofadr[0])]

    def export_metadata(self):
        return bindings(self.model, shipping=self.shipping_metadata())

    def shipping_metadata(self):
        model = self.model
        geom = lambda n: ref("geom", "objects/" + n)
        body = lambda n: ref("body", "objects/" + n)
        scanner = scanner_metadata(model, grippers=self.grippers)
        return {
            **scanner,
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
            "scissors": body("scissors"),
            "scissorHandles": [
                geom(f"{part}-hull-{i}")
                for part in ("fixed-blade", "moving-blade")
                for i in range(4)
            ]
            + [geom(f"{part}-grip") for part in ("fixed-blade", "moving-blade")],
            "jaw": body("scissor-jaw"),
            "spring": geom("visual-spring"),
            "hinge": ref("qpos", "objects/scissor-hinge"),
            "scissorSeats": [
                ref("equality", f"scissor-seat-{side}") for side in ("left", "right")
            ],
            "scissorPads": [
                [
                    ref("geom", f"{side}/scissor-{finger}-pad")
                    for finger in ("left", "right")
                ]
                for side in ("left", "right")
            ]
            if self.grippers
            else [[ids[-1] for ids in pair] for pair in scanner["fingers"]],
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
        }


create_scene = ShippingLabelScene
