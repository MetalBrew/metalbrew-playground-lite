from math import sqrt
from pathlib import Path

import mujoco

ASSETS = Path(__file__).with_name("shipping_label") / "assets"
STAND_HEIGHT = 0.015
UPRIGHT = (sqrt(0.5), 0, 0, sqrt(0.5))


def add_scanner(spec, stand_pos, *, quat=UPRIGHT, stand_height=STAND_HEIGHT):
    for name, rgba, metallic, roughness in (
        ("shell", (0.15, 0.19, 0.24, 1), 0, 0.7),
        ("rubber", (0.058, 0.072, 0.086, 1), 0, 0.85),
        ("trigger", (0.77, 0.26, 0.13, 1), 0, 0.64),
        ("window", (0.15, 0.24, 0.29, 1), 0.1, 0.29),
    ):
        spec.add_material(name=name, rgba=rgba, metallic=metallic, roughness=roughness)
    stand = (
        spec.worldbody.add_body(name="scanner-stand", pos=stand_pos, quat=quat)
        if stand_height
        else None
    )
    home = (*stand_pos[:2], stand_pos[2] + stand_height)
    scanner = spec.worldbody.add_body(name="scanner", pos=home, quat=quat)
    scanner.add_freejoint(name="scanner")
    for body, name, pos, size, mass in (
        (stand, "scanner-stand", (0, -0.001, 0.007), (0.013, 0.014, 0.007), None),
        (scanner, "scanner-handle", (0, 0.006, 0.039), (0.010, 0.012, 0.036), 0.052),
        (scanner, "scanner-head", (0, 0.002, 0.097), (0.021, 0.030, 0.021), 0.054),
    ):
        if body is None:
            continue
        body.add_geom(
            name=name,
            type=mujoco.mjtGeom.mjGEOM_BOX,
            pos=pos,
            size=size,
            group=3,
            contype=128,
            conaffinity=511,
            condim=4,
            friction=(1.25, 0.005, 0.0001),
            solref=(0.006, 1),
            **({} if mass is None else {"mass": mass}),
        )
    for name, body, material in (
        ("scanner", scanner, "shell"),
        ("button", scanner, "trigger"),
        ("monitor", scanner, "window"),
        ("stand", stand, "rubber"),
    ):
        if body is None:
            continue
        spec.add_mesh(
            name=name,
            file=str(ASSETS / (name + ".obj")),
            inertia=mujoco.mjtMeshInertia.mjMESH_INERTIA_SHELL,
            smoothnormal=True,
        )
        body.add_geom(
            name=f"visual-{name}",
            type=mujoco.mjtGeom.mjGEOM_MESH,
            meshname=name,
            material=material,
            group=1,
            contype=0,
            conaffinity=0,
            mass=0,
        )


def wuji_finger_geoms(model, side, finger, *, tip=False):
    prefix = f"{side}/{side[0]}_{finger}"
    return [
        g
        for g in range(model.ngeom)
        if model.geom_contype[g]
        and model.body(int(model.geom_bodyid[g])).name.startswith(prefix)
        and (
            not tip
            or model.body(int(model.geom_bodyid[g])).name.endswith("_tip_sensor_frame")
        )
    ]


def scanner_metadata(model, *, grippers):
    fingers = [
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
        for side in ("left", "right")
    ]
    if not grippers:
        fingers = [
            [
                wuji_finger_geoms(model, side, finger, tip=True)
                for finger in ("thumb_", "index_finger_")
            ]
            for side in ("left", "right")
        ]
    return {
        "scanner": model.body("objects/scanner").id,
        "scannerGeoms": [
            model.geom(f"objects/scanner-{part}").id for part in ("handle", "head")
        ],
        "scannerHome": model.body("objects/scanner").pos.tolist(),
        "fingers": fingers,
    }
