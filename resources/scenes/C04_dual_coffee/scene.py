from pathlib import Path

import mujoco as mj

from playground_lite.resources.scenes.A12_coffee.models import Models
from playground_lite.resources.scenes.shared.automation import Workcell, box, mesh, tag
from playground_lite.resources.scenes.shared.worktable import add_worktable

HERE = Path(__file__).resolve().parent


def create():
    s = mj.MjSpec()
    add_worktable(s, "wood")
    a = Models(s)
    a.machine()
    a.mugs()
    for n in ("cup_jade", "cup_clay", "cup_rack"):
        s.delete(s.body(n))
    for n in ("coffee_machine", "coffee_nozzle"):
        s.body(n).mocap = True
    nozzle = s.body("coffee_nozzle")
    for part in ["nozzle_collar", "nozzle_end", "nozzle_opening"]:
        g = s.geom(part)
        a.cylinder(
            nozzle,
            part + "_tip",
            (0, 0, g.pos[2] - 0.216),
            g.size[0],
            g.size[1] * 2,
            g.material,
        )
        s.delete(g)
    for j, y in enumerate([-0.080, 0.080]):
        box(
            nozzle,
            "plate" + str(j),
            (-0.105, y, -0.186),
            (0.04, 0.038, 0.004),
            (0.24, 0.32, 0.33),
            solid=True,
        )
        box(
            nozzle,
            "bridge" + str(j),
            (-0.085, y, -0.191),
            (0.072, 0.028, 0.006),
            (0.25, 0.35, 0.34),
        )
        tag(nozzle, 7 + j, -0.105, y, -0.184)
    key = s.body("button_espresso")
    for i, x in enumerate([-0.015, 0.015]):
        tag(key, 18 + i, x, 0, 0.004, 0.64)
    for j, y in enumerate([-0.330, 0.330]):
        tray = s.worldbody.add_body(name=f"dock{j}", pos=(0.460, y, 0.752), mocap=True)
        mesh(HERE, s, tray, f"tray{j}", "tray", (0, 0, -0.012), (0.17, 0.32, 0.31))
        box(
            tray,
            f"tray{j}_contact",
            (0, 0, -0.006),
            (0.216, 0.184, 0.012),
            (0.18, 0.27, 0.29),
            solid=True,
        ).group = 3
        for h in [-1, 1]:
            for axis in range(2):
                box(
                    tray,
                    f"edge{j}_{h}_{axis}",
                    (0.1045 * h * (1 - axis), 0.0885 * h * axis, 0.005),
                    (0.202, 0.007, 0.01) if axis else (0.007, 0.184, 0.01),
                    (0.17, 0.32, 0.31),
                    solid=True,
                ).group = 3
        for idx, x, y in [
            (12, 0.077, -0.058),
            (16, 0.077, 0.058),
            (20, -0.077, -0.058),
            (22, -0.077, 0.058),
        ]:
            tag(tray, idx + j, x, y, 0)
        for sign in [-1, 1]:
            box(
                tray,
                f"accent{j}_{sign}",
                (0, sign * 0.048, 0.0001),
                (0.054, 0.002, 0.0002),
                (0.87, 0.66, 0.32),
            )
    b = s.body("cup_ivory")
    for g in list(b.geoms):
        if g.group != 3 or "handle_contact" in g.name:
            s.delete(g)
    b.pos = (0.460, -0.339, 0.7521)
    b.quat = (0, 0, 0, 1)
    mesh(HERE, s, b, "vessel", "cup", (0, 0, 0), (0.94, 0.88, 0.75))
    for i, z in enumerate([0.0218, 0.064]):
        r = [0.0311, 0.0355][i]
        a.turn(
            "trim" + str(i),
            [
                (r - 0.0006, z - 0.0008),
                (r, z - 0.0008),
                (r, z + 0.0008),
                (r - 0.0006, z + 0.0008),
                (r - 0.0006, z - 0.0008),
            ],
        )
        b.add_geom(
            name="band" + str(i),
            type=mj.mjtGeom.mjGEOM_MESH,
            meshname="trim" + str(i),
            material="brass",
            contype=0,
            conaffinity=0,
            mass=0,
        )
    for sign in [-1, 1]:
        for z in [0.03, 0.054]:
            box(
                b,
                f"rib{sign}_{z}",
                (0.081, sign * 0.009, z),
                (0.076, 0.0004, 0.002),
                (0.72, 0.47, 0.21),
            )
        box(
            b,
            f"beam{sign}",
            (0.081, 0, 0.042 + sign * 0.012),
            (0.098, 0.018, 0.010),
            (0.3, 0.3, 0.3),
            solid=True,
        ).group = 3
    box(
        b,
        "grip",
        (0.145, 0, 0.052),
        (0.036, 0.036, 0.056),
        (0.82, 0.51, 0.17),
        solid=True,
    ).group = 3
    tag(b, 6, 0.145, 0, 0.080)
    b.mass = 0.275
    b.ipos = (0.018, 0, 0.036)
    b.inertia = (0.00023, 0.00069, 0.00066)
    return Workcell(s, ["cup_ivory"], (0.38, 0, 0.83, 0.97))
