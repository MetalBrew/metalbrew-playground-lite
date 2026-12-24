import mujoco as mj

from playground_lite.src.scenes.shared.build.automation import Workcell, box, tag
from playground_lite.src.scenes.shared.build.worktable import add_worktable


def create():
    spec = mj.MjSpec.from_string("""
    <mujoco>
      <compiler angle="radian"/>
      <worldbody>
        <body name="jack" pos=".29 -.16 .79">
          <geom name="lip" type="capsule" fromto=".104 -.026 .020 .104 .026 .020" size=".004"
                rgba=".73 .79 .84 1" contype="1024" conaffinity="2048" friction=".18"/>
          <body name="plug">
            <joint name="rail" type="slide" axis="1 0 0" range="0 .08" damping="3" frictionloss=".45" solreflimit=".004 1"/>
            <flexcomp name="clip" type="grid" dim="3" count="7 3 2" spacing=".006 .007 .003"
                      pos=".048 0 .016" euler="0 .32 0" radius=".0006" mass=".004" rgba=".99 .45 .07 1">
              <pin id="36 37 38 39 40 41"/>
              <elasticity young="2e6" poisson=".32" damping=".006"/>
              <contact selfcollide="none" contype="2048" conaffinity="1024" friction=".18" solref=".004 1"/>
            </flexcomp>
          </body>
        </body>
      </worldbody>
    </mujoco>""")
    add_worktable(spec, "light_gray")
    jack, plug = spec.body("jack"), spec.body("plug")
    slate, steel = (0.10, 0.16, 0.22), (0.63, 0.70, 0.76)
    blue, gold = (0.04, 0.42, 0.77), (0.98, 0.70, 0.16)
    box(jack, "base", (0.06, 0, -0.039), (0.26, 0.18, 0.022), slate, solid=True)
    box(
        jack,
        "pcb",
        (0.145, 0, -0.023),
        (0.085, 0.145, 0.01),
        (0.03, 0.37, 0.27),
        solid=True,
    )
    for i, side in enumerate((-1, 1)):
        box(
            jack, f"guide{i}", (0.03, side * 0.026, -0.021), (0.14, 0.008, 0.014), steel
        )
        box(
            jack,
            f"shell{i}",
            (0.128, side * 0.024, 0.003),
            (0.056, 0.006, 0.042),
            steel,
            solid=True,
        )
    box(jack, "stop", (0.157, 0, 0.003), (0.006, 0.042, 0.042), slate, solid=True)
    box(jack, "flag", (0.155, 0.055, -0.002), (0.038, 0.036, 0.032), slate, solid=True)
    tag(jack, 15, 0.155, 0.055, 0.014)
    box(plug, "carriage", (0, 0, -0.006), (0.046, 0.042, 0.042), blue, 0.09, True)
    box(plug, "paddle", (-0.018, 0, 0.022), (0.01, 0.076, 0.056), blue, 0.04, True)
    box(plug, "marker", (0, 0.055, 0.01), (0.036, 0.07, 0.008), blue, 0.01, True)
    tag(plug, 7, 0, 0.055, 0.014)
    box(
        plug,
        "nose",
        (0.048, 0, 0),
        (0.05, 0.038, 0.019),
        (0.61, 0.83, 0.94),
        0.026,
        True,
    )
    for i in range(8):
        box(
            plug, f"pin{i}", (0.0735, (i - 3.5) * 0.004, 0), (0.001, 0.002, 0.013), gold
        )
    return Workcell(spec, [], (0.345, -0.16, 0.80, 0.50))
