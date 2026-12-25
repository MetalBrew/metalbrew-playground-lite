from typing import ClassVar

import mujoco

from .models import (
    BUTTON_NAMES,
    BUTTON_SIZE,
    BUTTON_TRAVEL,
    CUP_LIP,
    CUP_NAMES,
    CUP_PROFILE,
    CUP_RADIUS,
    CUP_SHELL,
    DISPLAY_SIZE,
    DRIP,
    OUTLET,
    SERVE,
    SERVE_SIZE,
    Models,
)
from ...shared.build.references import bindings, ref
from ...shared.build.robot.scene import RobotScene
from ...shared.build.worktable import TABLE_TOP, TABLE_X, TABLE_Y, add_worktable


def workcell():
    spec = mujoco.MjSpec()
    add_worktable(spec, "wood")
    models = Models(spec)
    models.machine()
    models.mugs()
    models.serving_tray()
    spec.option.timestep = 0.001
    spec.option.tolerance = 1e-10
    spec.option.integrator = mujoco.mjtIntegrator.mjINT_DISCRETE
    model = spec.compile()
    model.opt.cone = mujoco.mjtCone.mjCONE_ELLIPTIC
    model.opt.impratio = 5
    data = mujoco.MjData(model)
    for _ in range(4000):
        mujoco.mj_step(model, data)
    mujoco.mj_kinematics(model, data)
    for finish in CUP_NAMES:
        name = f"cup_{finish}"
        body = spec.body(name)
        body.pos = data.body(name).xpos
        body.quat = data.body(name).xquat
    return spec


def bounds(center, size):
    x, y, z = center
    depth, width = size
    return {
        "x": (x - depth / 2, x + depth / 2),
        "y": (y - width / 2, y + width / 2),
        "z": z,
    }


class CoffeeScene(RobotScene):
    camera: ClassVar = {
        "position": [-0.37, 1.64, 0.76],
        "target": [0.46, 0.92, -0.035],
    }
    wrist_home_offset = (-0.245, 0, 0.105)

    def __init__(self, *, grippers=True):
        super().__init__(
            grippers=grippers,
            position_servos=True,
            environment=workcell(),
            object_names=tuple(f"cup_{name}" for name in CUP_NAMES),
        )
        self.tune_position_servos()

    def export_metadata(self):
        return bindings(self.model, coffee=self.coffee_metadata())

    def coffee_metadata(self):
        def body(name):
            return ref("body", f"objects/{name}")

        def geom(name):
            return ref("geom", f"objects/{name}")

        return {
            "buttons": [
                {
                    "drink": name,
                    "body": body(f"button_{name}"),
                    "qpos": ref("qpos", f"objects/button_{name}"),
                }
                for name in BUTTON_NAMES
            ],
            "buttonTravel": BUTTON_TRAVEL,
            "buttonSize": BUTTON_SIZE,
            "display": {"body": body("coffee_display"), "size": DISPLAY_SIZE},
            "cups": [
                {
                    "body": body(f"cup_{name}"),
                    "base": geom(f"cup_{name}_base_contact"),
                    "dof": ref("dof", f"objects/cup_{name}"),
                }
                for name in CUP_NAMES
            ],
            "cup": {
                "mouth": CUP_LIP,
                "radius": CUP_PROFILE[-1][0],
                "outerRadius": CUP_RADIUS,
                "base": CUP_PROFILE[0][1],
                "profile": CUP_PROFILE,
                "shell": CUP_SHELL,
            },
            "nozzle": body("coffee_nozzle"),
            "outlet": OUTLET,
            "drip": {
                **bounds((DRIP[0] + 0.009, *DRIP[1:]), (0.177, 0.247)),
                "geom": geom("drip_plate_contact"),
            },
            "serve": {**bounds(SERVE, SERVE_SIZE), "geom": geom("tray_body_contact")},
            "desk": {"x": TABLE_X, "y": TABLE_Y, "z": TABLE_TOP},
        }


create_scene = CoffeeScene
