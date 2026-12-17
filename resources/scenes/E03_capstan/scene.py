"""Half-wrap traction bench. SI units; dimensions and spring rates are teaching parameters."""

from math import cos, pi, sin

import mujoco as mj

from playground_lite.resources.scenes.shared.automation import Workcell, box
from playground_lite.resources.scenes.shared.worktable import TABLE_TOP, add_worktable

RADIUS = 0.09
SPAN = 0.36
PRELOAD = 6.0
RATE = 50.0
CABLE_K = 2000.0
DARK = (0.08, 0.13, 0.18)
STEEL = (0.46, 0.55, 0.62)
ROPE = (1, 0.68, 0.08)
BLUE = (0.04, 0.57, 0.92)
ORANGE = (0.97, 0.26, 0.06)


def cylinder(body, name, radius, z, height, color, mass=0):
    return body.add_geom(
        name=name,
        type=mj.mjtGeom.mjGEOM_CYLINDER,
        pos=(0, 0, z),
        size=(radius, height / 2, 0),
        rgba=(*color, 1),
        mass=mass,
        contype=0,
        conaffinity=0,
    )


def strand(body, start, end, radius=0.005):
    body.add_geom(
        type=mj.mjtGeom.mjGEOM_CAPSULE,
        fromto=(*start, *end),
        size=(radius, 0, 0),
        rgba=(*ROPE, 1),
        mass=0,
        contype=0,
        conaffinity=0,
    )


def create():
    spec = mj.MjSpec()
    add_worktable(spec, "light_gray")
    bench = spec.worldbody.add_body(name="bench", pos=(0.42, -0.2, TABLE_TOP + 0.072))
    box(bench, "base", (0, 0.21, -0.06), (0.34, 0.71, 0.024), DARK, solid=True)
    cylinder(bench, "hub", 0.065, -0.034, 0.028, STEEL)
    drum = bench.add_body(name="drum")
    drum.add_joint(name="shaft", axis=(0, 0, 1), damping=0.04)
    cylinder(drum, "capstan", RADIUS, 0, 0.034, STEEL, 1.4)
    cylinder(drum, "face", 0.081, 0.021, 0.008, DARK)
    cylinder(drum, "nut", 0.021, 0.029, 0.008, STEEL)
    box(drum, "pointer", (0, -0.05, 0.026), (0.012, 0.054, 0.002), ROPE)
    bench.add_site(name="outside", pos=(0, -0.11, 0))
    drive = spec.add_actuator(
        name="drive", target="shaft", trntype=mj.mjtTrn.mjTRN_JOINT
    )
    drive.set_to_position(kp=45, kv=1.4)
    spec.add_sensor(
        name="angle",
        type=mj.mjtSensor.mjSENS_JOINTPOS,
        objtype=mj.mjtObj.mjOBJ_JOINT,
        objname="shaft",
    )

    # GLB has no tendon primitive. Tangent rails keep the arc fixed in space;
    # overlapping straight sections follow the actual endpoints without a JS update.
    arc = [
        (RADIUS * cos(i * pi / 32), -RADIUS * sin(i * pi / 32), 0) for i in range(33)
    ]
    for start, end in zip(arc, arc[1:]):
        strand(bench, start, end)
    for side, x, color in (("blue", -RADIUS, BLUE), ("orange", RADIUS, ORANGE)):
        box(bench, side + "_rail", (x, SPAN, -0.04), (0.044, 0.36, 0.016), STEEL)
        for i in range(-6, 7):
            box(
                bench,
                f"{side}_tick{i}",
                (x * 1.53, SPAN + i * 0.02, -0.047),
                (0.024 if i == 0 else 0.013, 0.003, 0.002),
                color if i == 0 else STEEL,
            )
        carriage = bench.add_body(name=side, pos=(x, SPAN, 0))
        carriage.add_joint(
            name=side,
            type=mj.mjtJoint.mjJNT_SLIDE,
            axis=(0, 1, 0),
            range=(-0.09, 0.09),
            stiffness=RATE,
            springref=PRELOAD / RATE,
            damping=2,
        )
        box(carriage, side, (0, 0.026, -0.008), (0.072, 0.052, 0.048), color, 0.5, True)
        box(carriage, side + "_line", (0, 0.004, 0.017), (0.068, 0.004, 0.002), DARK)
        # The welded, massless eye transmits only the cable force to the carriage.
        eye = carriage.add_body(name=side + "_eye")
        eye.add_site(name=side, pos=(0, 0, 0))
        strand(bench, (x, 0, 0), (x, 0.24, 0))
        strand(eye, (0, -0.24, 0), (0, 0, 0), 0.0052)
        spec.add_sensor(
            name=side + "_force",
            type=mj.mjtSensor.mjSENS_FORCE,
            objtype=mj.mjtObj.mjOBJ_SITE,
            objname=side,
        )
        spec.add_sensor(
            name=side + "_position",
            type=mj.mjtSensor.mjSENS_JOINTPOS,
            objtype=mj.mjtObj.mjOBJ_JOINT,
            objname=side,
        )

    length = 2 * SPAN + pi * RADIUS
    cable = spec.add_tendon(
        name="rope",
        stiffness=CABLE_K,
        damping=8,
        springlength=(0, length - PRELOAD / CABLE_K),
        solref_friction=(0.004, 1),
        solimp_friction=(0.999, 0.999, 0.001, 0.5, 2),
    )
    cable.wrap_site("blue")
    cable.wrap_geom("capstan", "outside").capstan = 0.30
    cable.wrap_site("orange")
    return Workcell(spec, [], (0.42, 0, 0.81, 0.8))
