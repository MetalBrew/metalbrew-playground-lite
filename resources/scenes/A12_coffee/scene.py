import mujoco

from ..A01_basic.scene import BasicOperationScene
from ..shared.worktable import TABLE_TOP, TABLE_X, TABLE_Y, add_worktable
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


def workcell():
    spec = mujoco.MjSpec()
    add_worktable(spec, "wood")
    models = Models(spec)
    models.machine()
    models.mugs()
    models.serving_tray()
    model = spec.compile()
    model.opt.timestep = 0.002
    model.opt.cone = mujoco.mjtCone.mjCONE_ELLIPTIC
    model.opt.impratio = 5
    data = mujoco.MjData(model)
    for _ in range(2000):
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


class CoffeeScene(BasicOperationScene):
    wrist_home_offset = (-0.245, 0, 0.105)

    def __init__(self, *, grippers=True):
        super().__init__(
            grippers=grippers,
            position_servos=True,
            environment=workcell(),
            object_names=tuple(f"cup_{name}" for name in CUP_NAMES),
        )
        self.tune_position_servos()

    def coffee_metadata(self):
        model = self.model
        body = lambda name: model.body(f"objects/{name}").id
        joint = lambda name: model.joint(f"objects/{name}").id
        geom = lambda name: model.geom(f"objects/{name}").id
        return {
            "buttons": [
                {
                    "drink": name,
                    "body": body(f"button_{name}"),
                    "qpos": int(model.jnt_qposadr[joint(f"button_{name}")]),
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
                    "dof": int(model.jnt_dofadr[joint(f"cup_{name}")]),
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
