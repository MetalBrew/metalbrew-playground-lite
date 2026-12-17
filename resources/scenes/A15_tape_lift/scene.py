"""Robot-mounted version of google-deepmind/mujoco model/flex/tape_lift.xml.

Flex parameters adapted from Copyright 2026 DeepMind Technologies Limited,
licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).
"""

import mujoco as mj

from playground_lite.resources.scenes.shared.automation import Workcell, box
from playground_lite.resources.scenes.shared.worktable import TABLE_TOP, add_worktable


class TapeLift(Workcell):
    def configure_spec(self, spec):
        super().configure_spec(spec)
        tool = spec.body("right/dm_right_gripper_base")
        # In the starting pose the gripper axes point down, back and left.
        box(
            tool,
            "crosshead",
            (0.146, -0.023, 0),
            (0.009, 0.050, 0.009),
            (0.2, 0.32, 0.41),
        )
        box(tool, "stem", (0.167, -0.023, 0), (0.042, 0.007, 0.009), (0.65, 0.71, 0.76))
        box(tool, "bar", (0.19, -0.023, 0), (0.005, 0.006, 0.046), (0.2, 0.32, 0.41))
        # Site pairs fix only the first row to the bar, independent of robot qpos0.
        for i in range(5):
            end = "right_tcp" if i == 2 else f"bar_{i}"
            tool.add_site(name=end, pos=(0.19, -0.023, (i - 2) * 0.009))
            spec.body(f"objects/tape_{i}").add_site(name=f"edge_{i}")
            spec.add_equality(
                type=mj.mjtEq.mjEQ_CONNECT,
                objtype=mj.mjtObj.mjOBJ_SITE,
                name1=f"edge_{i}",
                name2=end,
                solref=(0.004, 1),
                solimp=(0.99, 0.999, 0.0001, 0.5, 2),
            )


def create():
    spec = mj.MjSpec.from_string(f"""
    <mujoco>
      <worldbody>
        <flexcomp name="cube" type="grid" dim="3" dof="trilinear" count="3 3 3"
                  cellcount="2 2 2" spacing=".025 .025 .025" pos=".410 -.1 {TABLE_TOP + 0.042}"
                  radius=".001" mass=".032" rgba=".88 .38 .28 1">
          <elasticity young="4500" poisson=".35" damping=".012"/>
          <contact ipc="true" contype="128" conaffinity="511" selfcollide="none"
                   friction=".8 .005 .0001"/>
        </flexcomp>
        <flexcomp name="tape" type="grid" dim="2" count="19 5 1" spacing=".00611 .009 .009"
                  pos=".41499 -.1 {TABLE_TOP + 0.0682}" radius=".0008" mass=".0015"
                  rgba=".95 .76 .16 1">
          <elasticity young="3e6" poisson=".25" thickness=".00025" elastic2d="both" damping=".002"/>
          <contact ipc="true" contype="128" conaffinity="511" selfcollide="none"
                   adhesion="6200" gap=".0025" adhesionside="neg"/>
        </flexcomp>
      </worldbody>
    </mujoco>""")
    add_worktable(spec, "light_gray")
    box(
        spec.worldbody,
        "plate",
        (0.415, -0.1, TABLE_TOP + 0.008),
        (0.22, 0.14, 0.016),
        (0.13, 0.18, 0.23),
        solid=True,
    )
    scene = TapeLift(spec, [], (0.415, -0.1, 0.81, 0.32))
    scene.model.opt.solver = mj.mjtSolver.mjSOL_NEWTON
    scene.model.opt.iterations = 100
    scene.model.opt.tolerance = 1e-6
    # Right-arm IK for the bar at (0.360, -0.100, 0.8082) m.
    scene.home[3:10] = (
        -1.34200337,
        -0.62807039,
        1.74004725,
        -0.03810906,
        1.10880645,
        0.39132973,
        1.13267333,
    )
    scene.reset()
    return scene
