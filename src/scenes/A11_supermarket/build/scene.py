import json
from pathlib import Path
from typing import ClassVar

import mujoco
from PIL import Image
from scipy.spatial.transform import Rotation

from ...shared.build.basket import BASKET, BASKET_OPENING, BASKET_RIM, CONTACT, VISUAL
from ...shared.build.references import bindings, ref
from ...shared.build.robot.scene import RobotScene
from ...shared.build.scanner.model import add_scanner, scanner_metadata
from ...shared.build.worktable import TABLE_TOP, add_worktable
from .models import (
    SCREEN,
    SCREEN_SURFACE,
    SHELVES,
    Models,
)

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "assets"
CATALOG = json.loads((HERE / "catalog.json").read_text())
ASSET_INFO = json.loads((ASSETS / "models.json").read_text())
RACK_CENTER = (0.519, 0.264, TABLE_TOP)
RACK_YAW = 19
SCANNER = (0.250, -0.425)
SCANNER_YAW = 56
SCANNER_SEAT = 0.035
PRODUCTS = ASSET_INFO["products"]
RAY_MESHES = frozenset(
    f"objects/{name}" for sku in PRODUCTS for name in (sku, f"{sku}_label")
) | {"objects/worktable_slab"}


def merchandise(spec, rack_rotation):
    for sku, item in CATALOG.items():
        mesh = PRODUCTS[sku]
        scale = item.get("graspScale", 1)
        for name, filename in (
            (sku, f"{sku}.obj"),
            (f"{sku}_label", f"{sku}-label.obj"),
        ):
            spec.add_mesh(
                name=name,
                file=str(ASSETS / filename),
                scale=(scale, scale, scale),
                inertia=mujoco.mjtMeshInertia.mjMESH_INERTIA_SHELL,
            )
        length, width, height = (dimension * scale for dimension in mesh["size"])
        roll = item.get("roll", 0)
        visual_pose = {
            "pos": (0, 0, height if roll else 0),
            "quat": Rotation.from_euler("x", roll, degrees=True).as_quat(
                scalar_first=True
            ),
        }
        cylinder = item["shape"] == "cylinder"
        dimensions = (
            (min(length, width) * 0.492, height / 2, 0)
            if cylinder
            else (length / 2, width / 2, height / 2)
        )
        for serial, (x, y, shelf, yaw) in zip(
            mesh["serials"], item["slots"], strict=True
        ):
            name = f"product_{serial}"
            with Image.open(ASSETS / f"{sku}-{serial}.webp") as image:
                texture = spec.add_texture(
                    name=name,
                    type=mujoco.mjtTexture.mjTEXTURE_2D,
                    width=image.width,
                    height=image.height,
                    nchannel=3,
                )
                texture.data = image.convert("RGB").tobytes()
            material = spec.add_material(
                name=name, rgba=(1, 1, 1, 1), metallic=0, roughness=0.53
            )
            material.textures = ["", texture.name, *([""] * 8)]
            pos = rack_rotation.apply((x, y, SHELVES[shelf] - TABLE_TOP + 0.0007))
            rotation = rack_rotation * Rotation.from_euler("z", yaw, degrees=True)
            body = spec.worldbody.add_body(
                name=name,
                pos=pos + RACK_CENTER,
                quat=rotation.as_quat(scalar_first=True),
            )
            body.add_freejoint(name=name)
            body.add_geom(
                name=name,
                group=1,
                type=mujoco.mjtGeom.mjGEOM_MESH,
                meshname=sku,
                material=material.name,
                **VISUAL,
                **visual_pose,
            )
            body.add_geom(
                name=f"{name}_label",
                group=3,
                type=mujoco.mjtGeom.mjGEOM_MESH,
                meshname=f"{sku}_label",
                **VISUAL,
                **visual_pose,
            )
            body.add_geom(
                name=f"{name}_proxy",
                type=mujoco.mjtGeom.mjGEOM_CYLINDER
                if cylinder
                else mujoco.mjtGeom.mjGEOM_BOX,
                pos=(0, 0, height / 2),
                size=dimensions,
                mass=item["mass"],
                **(CONTACT | {"group": 5, "friction": (1.35, 0.011, 0.0005)}),
            )


def workcell():
    spec = mujoco.MjSpec()
    add_worktable(spec, "wood")
    spec.geom("tabletop").group = 5
    models = Models(spec)
    rack_rotation = Rotation.from_euler("z", RACK_YAW, degrees=True)
    models.rack(RACK_CENTER, rack_rotation.as_quat(scalar_first=True))
    models.shopping_basket()
    models.terminal()
    scanner_quat = Rotation.from_euler("z", SCANNER_YAW, degrees=True).as_quat(
        scalar_first=True
    )
    models.scanner_dock(*SCANNER, SCANNER_SEAT, scanner_quat)
    add_scanner(
        spec,
        (*SCANNER, TABLE_TOP + SCANNER_SEAT - 0.0025),
        quat=scanner_quat,
        stand_height=0,
    )
    merchandise(spec, rack_rotation)
    return spec


class SupermarketScene(RobotScene):
    camera: ClassVar = {
        "position": [-0.90, 2.56, 0.207],
        "target": [0.49, 0.85, 0.065],
    }
    gripper_home_offset = (-0.14, 0, 0.14)
    hand_home_offset = (-0.24, 0, 0.105)
    ray_meshes = RAY_MESHES

    def __init__(self, *, grippers=True):
        names = tuple(
            f"product_{serial}"
            for model in PRODUCTS.values()
            for serial in model["serials"]
        )
        super().__init__(
            grippers=grippers,
            position_servos=True,
            environment=workcell(),
            object_names=("scanner", *names),
        )
        self.tune_position_servos()

    def export_metadata(self):
        return bindings(self.model, supermarket=self.supermarket_metadata())

    def supermarket_metadata(self):
        model = self.model
        body = lambda name: ref("body", f"objects/{name}")
        geom = lambda name: ref("geom", f"objects/{name}")
        return {
            **scanner_metadata(model, grippers=self.grippers),
            "units": [
                {
                    "sku": sku,
                    "serial": serial,
                    "label": geom(f"product_{serial}_label"),
                    "body": body(f"product_{serial}"),
                    "dof": ref("dof", f"objects/product_{serial}"),
                }
                for sku, info in PRODUCTS.items()
                for serial in info["serials"]
            ],
            "basket": {
                "body": body("shopping_basket"),
                "center": BASKET,
                "opening": BASKET_OPENING,
                "height": BASKET_RIM,
            },
            "display": {
                "body": body("order_display"),
                "size": SCREEN,
                "surface": SCREEN_SURFACE,
            },
        }


create_scene = SupermarketScene
