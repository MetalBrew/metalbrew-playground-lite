import mujoco as mj

from playground_lite.src.scenes.shared.build.automation import Workcell, box, tag
from playground_lite.src.scenes.shared.build.worktable import add_worktable


def create():
    spec = mj.MjSpec.from_string('''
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
    </mujoco>''')
    add_worktable(spec, "light_gray")
    jack, plug = spec.body("jack"), spec.body("plug")
    slate, steel = (.10, .16, .22), (.63, .70, .76)
    blue, gold = (.04, .42, .77), (.98, .70, .16)
    box(jack, "base", (.06, 0, -.039), (.26, .18, .022), slate, solid=True)
    box(jack, "pcb", (.145, 0, -.023), (.085, .145, .01), (.03, .37, .27), solid=True)
    for i, side in enumerate((-1, 1)):
        box(jack, f"guide{i}", (.03, side * .026, -.021), (.14, .008, .014), steel)
        box(jack, f"shell{i}", (.128, side * .024, .003), (.056, .006, .042), steel, solid=True)
    box(jack, "stop", (.157, 0, .003), (.006, .042, .042), slate, solid=True)
    box(jack, "flag", (.155, .055, -.002), (.038, .036, .032), slate, solid=True)
    tag(jack, 15, .155, .055, .014)
    box(plug, "carriage", (0, 0, -.006), (.046, .042, .042), blue, .09, True)
    box(plug, "paddle", (-.018, 0, .022), (.01, .076, .056), blue, .04, True)
    box(plug, "marker", (0, .055, .01), (.036, .07, .008), blue, .01, True)
    tag(plug, 7, 0, .055, .014)
    box(plug, "nose", (.048, 0, 0), (.05, .038, .019), (.61, .83, .94), .026, True)
    for i in range(8):
        box(plug, f"pin{i}", (.0735, (i - 3.5) * .004, 0), (.001, .002, .013), gold)
    return Workcell(spec, [], (.345, -.16, .80, .50))
