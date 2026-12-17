import mujoco
import numpy as np

from ..A01_basic.scene import BasicOperationScene
from ..shared.worktable import add_worktable
from .models import (
    BED,
    BED_SIZE,
    DISPLAY_SIZE,
    DOOR_ANGLE,
    LID_ANGLE,
    PLATE_SIZE,
    PLATE_THICKNESS,
    PLATES,
    PRINTER,
    SLOT_Y,
    SPOOL_HEIGHT,
    SPOOLS,
    Models,
)

SLIDING_FRICTION = 0.20
PLATE_CONTACT_SUFFIXES = ("", "_tab")


def workcell():
    spec = mujoco.MjSpec()
    spec.compiler.degree = False
    add_worktable(spec, "wood")
    design = Models(spec)
    printer = spec.worldbody.add_body(name="printer", pos=PRINTER)
    design.shell(printer)
    design.door(printer)
    design.chamber(printer)
    design.ams(printer)
    design.plates()
    for plate in PLATES:
        for suffix in PLATE_CONTACT_SUFFIXES:
            spec.add_pair(
                name=f"bed_plate_{plate}{suffix}",
                geomname1="bed_magnet_contact",
                geomname2=f"plate_{plate}{suffix}_contact",
                condim=4,
                friction=(SLIDING_FRICTION, SLIDING_FRICTION, 0.005, 0.0001, 0.0001),
                solref=(0.006, 1),
            )
    design.spools()
    return spec


class PrintingScene(BasicOperationScene):
    wrist_home_offset = (-0.245, 0, 0.105)

    def __init__(self, *, grippers=True):
        super().__init__(
            grippers=grippers,
            position_servos=True,
            base_z=0.90,
            environment=workcell(),
            object_names=(
                *(f"plate_{name}" for name in PLATES),
                *(f"spool_{name}" for name, *_ in SPOOLS),
            ),
        )
        hinges = [
            self.model.joint(f"objects/{name}") for name in ("glass_door", "ams_lid")
        ]
        self.object_q = np.sort(
            np.concatenate((self.object_q, [entry.qposadr[0] for entry in hinges]))
        )
        self.object_v = np.sort(
            np.concatenate((self.object_v, [entry.dofadr[0] for entry in hinges]))
        )
        self.tune_position_servos()

    def printing_metadata(self):
        model = self.model

        def body(name):
            return model.body(f"objects/{name}").id

        def joint(name):
            entry = model.joint(f"objects/{name}")
            return {"qpos": int(entry.qposadr[0]), "dof": int(entry.dofadr[0])}

        return {
            "bed": {
                "center": np.add(PRINTER, BED),
                "size": BED_SIZE,
                "slidingFriction": SLIDING_FRICTION,
            },
            "plate": {"size": PLATE_SIZE, "thickness": PLATE_THICKNESS},
            "plates": [
                {
                    "name": name,
                    "body": body(f"plate_{name}"),
                    "bedPairs": [
                        model.pair(f"objects/bed_plate_{name}{suffix}").id
                        for suffix in PLATE_CONTACT_SUFFIXES
                    ],
                    **joint(f"plate_{name}"),
                }
                for name in PLATES
            ],
            "spools": [
                {
                    "body": body(f"spool_{name}"),
                    "fill": fill,
                    "color": name,
                    **joint(f"spool_{name}"),
                }
                for name, fill, _ in SPOOLS
            ],
            "slots": [
                {
                    "center": (PRINTER[0], PRINTER[1] + y, PRINTER[2] + SPOOL_HEIGHT),
                    "initialFill": SPOOLS[i][1] if i < 2 else None,
                }
                for i, y in enumerate(SLOT_Y)
            ],
            "door": {
                **joint("glass_door"),
                "limit": DOOR_ANGLE,
                "detent": 0.045,
                "latchRange": 0.14,
            },
            "lid": {**joint("ams_lid"), "limit": LID_ANGLE, "detent": 0.40},
            "display": {"body": body("printer_display"), "size": DISPLAY_SIZE},
            "marks": {
                name: body(name)
                for name in (
                    "printer_brand",
                    "side_brand",
                    "ams_brand",
                    "rack_brand",
                    *(
                        f"plate_{plate}_{side}"
                        for plate in PLATES
                        for side in ("mark", "reverse")
                    ),
                )
            },
        }
